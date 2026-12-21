import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { JwtService, JwtSignOptions } from "@nestjs/jwt";
import { Prisma, Share, User, ShareSecurity } from "@prisma/client";
import * as archiver from "archiver";
import * as argon from "argon2";
import * as crypto from "crypto";
import * as fs from "fs";
import * as moment from "moment";
import { pipeline } from "stream/promises";
import { I18nService } from "nestjs-i18n";
import { ClamScanService } from "src/clamscan/clamscan.service";
import { ConfigService } from "src/config/config.service";
import { EmailService } from "src/email/email.service";
import { FileService } from "src/file/file.service";
import { PrismaService } from "src/prisma/prisma.service";
import { retryOnUniqueConflict } from "src/prisma/unique-conflict";
import { ReverseShareService } from "src/reverseShare/reverseShare.service";
import { SystemService } from "src/system/system.service";
import { parseRelativeDateToAbsolute } from "src/utils/date.util";
import { byteToHumanSizeString } from "src/utils/fileSize.util";
import { getUserActiveStorageUsage } from "src/utils/storageQuota.util";
import { SHARE_DIRECTORY } from "../constants";
import { CreateShareDTO } from "./dto/createShare.dto";
import { UpdateShareDTO } from "./dto/updateShare.dto";

const MAX_INT32 = 2147483647;

@Injectable()
export class ShareService {
  private readonly logger = new Logger(ShareService.name);
  private readonly activeZipBuilds = new Set<string>();
  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private fileService: FileService,
    private emailService: EmailService,
    private config: ConfigService,
    private jwtService: JwtService,
    private reverseShareService: ReverseShareService,
    private clamScanService: ClamScanService,
    private systemService: SystemService,
    private readonly i18n: I18nService,
  ) {}

  async create(share: CreateShareDTO, user?: User, reverseShareToken?: string) {
    const isReverseValid = reverseShareToken
      ? await this.reverseShareService.isValid(reverseShareToken)
      : false;

    const reverseShare = isReverseValid
      ? await this.reverseShareService.getByToken(reverseShareToken)
      : null;

    const quotaOwner = reverseShare ? reverseShare.creator : user;

    if (!reverseShare && user) {
      if (user.allowShare === false) {
        throw new ForbiddenException(this.i18n.t("share.notAllowedToShare"));
      }

      if (user.maxShares != null && user.maxShares > 0) {
        const activeSharesCount = await this.prisma.share.count({
          where: {
            creatorId: user.id,
            uploadLocked: true,
            OR: [
              { expiration: { gt: new Date() } },
              { expiration: { equals: moment(0).toDate() } },
            ],
          },
        });
        if (activeSharesCount >= user.maxShares) {
          throw new BadRequestException(
            this.i18n.t("share.maxSharesExceeded", {
              args: { max: user.maxShares },
            }),
          );
        }
      }
    }

    if (share.size) {
      const systemInfo = await this.systemService.getSystemInfo();
      if (systemInfo && systemInfo.total - systemInfo.used < share.size) {
        throw new BadRequestException(this.i18n.t("share.notEnoughSpace"));
      }

      if (quotaOwner?.storageQuotaLimit) {
        const quotaLimit = parseInt(quotaOwner.storageQuotaLimit);
        const activeStorageUsage = await getUserActiveStorageUsage(
          this.prisma,
          quotaOwner.id,
        );

        const projectedUsage = activeStorageUsage + share.size;
        if (projectedUsage > quotaLimit) {
          const exceededBytes = projectedUsage - quotaLimit;
          const exceededSize = byteToHumanSizeString(exceededBytes);
          throw new BadRequestException(
            reverseShare
              ? this.i18n.t("share.reverseShareQuotaExceeded", {
                  args: { exceededSize },
                })
              : this.i18n.t("share.storageQuotaExceeded", {
                  args: { exceededSize },
                }),
          );
        }
      }
    }

    if (!(await this.isShareIdAvailable(share.id)).isAvailable)
      throw new BadRequestException(this.i18n.t("share.idInUse"));

    if (!share.security || Object.keys(share.security).length == 0)
      share.security = undefined;

    if (share.security?.restrictToRecipients && share.security?.password) {
      throw new BadRequestException(
        "Cannot set a password on a share restricted to recipients.",
      );
    }

    if (share.security?.password) {
      share.security.password = await argon.hash(share.security.password);
    }

    if (
      this.configService.get("share.enableUserRecipients") &&
      share.security?.restrictToRecipients
    ) {
      if (!share.recipients?.length) {
        throw new BadRequestException(
          "A share restricted to recipients must have at least one recipient.",
        );
      }
      // Note: we intentionally do NOT check whether the recipient emails belong
      // to registered accounts. Doing so would leak which emails have an account
      // (account enumeration). Recipients who aren't registered yet simply sign
      // up to gain access (see ShareSecurityGuard); if signups are disabled they
      // can't access it.
    }

    let expirationDate: Date;

    // If share is created by a reverse share token override the expiration date
    if (reverseShare) {
      expirationDate = reverseShare.shareExpiration;
    } else {
      expirationDate = this.parseExpiration(share.expiration);
      if (!user?.isAdmin) {
        this.validateExpiration(expirationDate);
      }
    }

    fs.mkdirSync(`${SHARE_DIRECTORY}/${share.id}`, {
      recursive: true,
    });

    const {
      size: _size,
      security: _security,
      recipients: _recipients,
      expiration: _expiration,
      ...shareData
    } = share;

    const shareTuple = await this.prisma.share.create({
      data: {
        ...shareData,
        expiration: expirationDate,
        creator: { connect: user ? { id: user.id } : undefined },
        security: { create: share.security },
        recipients: {
          create: share.recipients
            ? share.recipients.map((email) => ({ email }))
            : [],
        },
        storageProvider: this.configService.get("s3.enabled") ? "S3" : "LOCAL",
      },
    });

    if (reverseShare) {
      // Assign share to reverse share token
      await this.prisma.reverseShare.update({
        where: { token: reverseShareToken },
        data: {
          shares: {
            connect: { id: shareTuple.id },
          },
        },
      });
    }

    return shareTuple;
  }

  async createZip(shareId: string) {
    if (this.activeZipBuilds.has(shareId)) return;
    this.activeZipBuilds.add(shareId);

    const share = await this.prisma.share.findUnique({
      where: { id: shareId },
      select: { id: true },
    });

    if (!share) {
      this.activeZipBuilds.delete(shareId);
      return;
    }

    const sharePath = `${SHARE_DIRECTORY}/${share.id}`;
    const zipPath = `${sharePath}/archive.zip`;

    if (this.config.get("s3.enabled")) {
      await this.prisma.share
        .update({
          where: { id: shareId },
          data: { isZipReady: true },
        })
        .catch((error) => {
          this.logger.error(
            `Failed to update isZipReady for S3 share ${shareId}`,
            error,
          );
        });
      this.activeZipBuilds.delete(shareId);
      return;
    }

    try {
      const files = await this.prisma.file.findMany({ where: { shareId } });
      const archive = archiver("zip", {
        zlib: { level: this.config.get("share.zipCompressionLevel") },
      });

      archive.on("warning", (err) => archive.destroy(err));

      const writeStream = fs.createWriteStream(zipPath);

      for (const file of files) {
        archive.file(`${sharePath}/${file.id}`, {
          name: file.name,
        });
      }

      await Promise.all([pipeline(archive, writeStream), archive.finalize()]);

      await this.prisma.share.update({
        where: { id: shareId },
        data: { isZipReady: true },
      });
    } catch (error) {
      this.logger.error(`Failed to create zip for share ${shareId}`, error);
      await fs.promises.rm(zipPath, { force: true }).catch(() => {});
    } finally {
      this.activeZipBuilds.delete(shareId);
    }
  }

  async complete(id: string, reverseShareToken?: string) {
    const share = await this.prisma.share.findUnique({
      where: { id },
      include: {
        files: true,
        recipients: true,
        creator: true,
        reverseShare: { include: { creator: true } },
      },
    });

    if (await this.isShareCompleted(id))
      throw new BadRequestException(this.i18n.t("share.alreadyCompleted"));

    if (share.files.length == 0)
      throw new BadRequestException(
        this.i18n.t("share.completionRequiresFile"),
      );

    if (!share.reverseShare && share.creator) {
      if (share.creator.allowShare === false) {
        throw new ForbiddenException(this.i18n.t("share.notAllowedToShare"));
      }

      if (share.creator.maxShares != null && share.creator.maxShares > 0) {
        const activeSharesCount = await this.prisma.share.count({
          where: {
            creatorId: share.creator.id,
            uploadLocked: true,
            OR: [
              { expiration: { gt: new Date() } },
              { expiration: { equals: moment(0).toDate() } },
            ],
          },
        });
        if (activeSharesCount >= share.creator.maxShares) {
          throw new BadRequestException(
            this.i18n.t("share.maxSharesExceeded", {
              args: { max: share.creator.maxShares },
            }),
          );
        }
      }
    }

    // Create a zip of all files
    if (share.files.length > 1) void this.createZip(id);

    const recipientEmails = share.recipients.map((r) => r.email);
    const matchedUsers =
      recipientEmails.length > 0
        ? await this.prisma.user.findMany({
            where: { email: { in: recipientEmails } },
            select: {
              id: true,
              email: true,
              displayName: true,
              username: true,
            },
          })
        : [];
    const userByEmail = new Map(matchedUsers.map((u) => [u.email, u]));

    // Send email for each recipient
    for (const recipient of share.recipients) {
      const userDetails = userByEmail.get(recipient.email);

      await this.emailService.sendMailToShareRecipients(
        recipient.email,
        recipient.id,
        share.id,
        share.creator || share.reverseShare?.creator,
        share.description,
        share.expiration,
        userDetails?.displayName || userDetails?.username,
      );
    }

    // Auto-link email recipients who are registered users so the share appears in their dashboard
    if (this.configService.get("share.enableUserRecipients")) {
      for (const matchedUser of matchedUsers) {
        await retryOnUniqueConflict(() =>
          this.prisma.shareUserRecipient.upsert({
            where: {
              userId_shareId: { userId: matchedUser.id, shareId: share.id },
            },
            create: { userId: matchedUser.id, shareId: share.id },
            update: {},
          }),
        );
      }
    }

    const notifyReverseShareCreator = share.reverseShare
      ? this.config.get("smtp.enabled") &&
        share.reverseShare.sendEmailNotification
      : undefined;

    if (notifyReverseShareCreator) {
      await this.emailService.sendMailToReverseShareCreator(
        share.reverseShare.creator.email,
        share.id,
        share.reverseShare.creator.displayName ||
          share.reverseShare.creator.username,
      );
    }

    // Check if any file is malicious with ClamAV
    void this.clamScanService.checkAndRemove(share.id);

    if (share.reverseShare) {
      await this.prisma.reverseShare.update({
        where: { id: share.reverseShare.id },
        data: { remainingUses: { decrement: 1 } },
      });
    }

    const updatedShare = await this.prisma.share.update({
      where: { id },
      data: { uploadLocked: true },
    });

    return {
      ...updatedShare,
      notifyReverseShareCreator,
    };
  }

  async revertComplete(id: string) {
    const share = await this.prisma.share.findUnique({
      where: { id },
      include: { reverseShare: true },
    });

    if (!share) throw new NotFoundException(this.i18n.t("share.notFound"));

    if (share.uploadLocked && share.reverseShare) {
      await this.prisma.reverseShare.update({
        where: { id: share.reverseShare.id },
        data: { remainingUses: { increment: 1 } },
      });
    }

    return this.prisma.share.update({
      where: { id },
      data: { uploadLocked: false, isZipReady: false },
    });
  }

  async getShares() {
    const shares = await this.prisma.share.findMany({
      orderBy: {
        expiration: "desc",
      },
      include: { files: true, creator: true, security: true, recipients: true },
    });

    return shares.map((share) => this.transformShare(share));
  }

  async getSharesByUser(userId: string) {
    const shares = await this.prisma.share.findMany({
      where: {
        creator: { id: userId },
        uploadLocked: true,
        // We want to grab any shares that are not expired or have their expiration date set to "never" (unix 0)
        OR: [
          { expiration: { gt: new Date() } },
          { expiration: { equals: moment(0).toDate() } },
        ],
      },
      orderBy: {
        expiration: "desc",
      },
      include: { recipients: true, files: true, security: true, creator: true },
    });

    return shares.map((share) => this.transformShare(share));
  }

  async get(id: string): Promise<any> {
    const share = await this.prisma.share.findUnique({
      where: { id },
      include: {
        files: {
          orderBy: {
            name: "asc",
          },
        },
        creator: true,
        security: true,
      },
    });

    if (share.removedReason)
      throw new NotFoundException(share.removedReason, "share_removed");

    if (!share || !share.uploadLocked)
      throw new NotFoundException(this.i18n.t("share.notFound"));
    return {
      ...share,
      hasPassword: !!share.security?.password,
    };
  }

  async getMetaData(id: string) {
    const share = await this.prisma.share.findUnique({
      where: { id },
      include: {
        _count: {
          select: { files: true },
        },
      },
    });

    if (!share || !share.uploadLocked)
      throw new NotFoundException(this.i18n.t("share.notFound"));

    if (
      !share.isZipReady &&
      share._count.files > 1 &&
      !this.activeZipBuilds.has(id)
    ) {
      void this.createZip(id);
    }

    return share;
  }

  async remove(shareId: string, isDeleterAdmin = false) {
    const share = await this.prisma.share.findUnique({
      where: { id: shareId },
    });

    if (!share) throw new NotFoundException(this.i18n.t("share.notFound"));

    if (!share.creatorId && !isDeleterAdmin)
      throw new ForbiddenException(this.i18n.t("share.anonymousNoDelete"));

    await this.fileService.deleteAllFiles(shareId);
    await this.prisma.share.delete({ where: { id: shareId } });
  }

  async expire(shareId: string) {
    const share = await this.prisma.share.findUnique({
      where: { id: shareId },
    });

    if (!share) throw new NotFoundException(this.i18n.t("share.notFound"));

    if (!share.creatorId) {
      throw new ForbiddenException(this.i18n.t("share.anonymousNoExpire"));
    }

    await this.prisma.share.update({
      where: { id: shareId },
      data: { expiration: moment().toDate() },
    });
  }

  async update(
    shareId: string,
    body: UpdateShareDTO,
    user?: User,
    share?: Share & { security?: ShareSecurity },
  ) {
    const currentShare =
      share ||
      (await this.prisma.share.findUnique({
        where: { id: shareId },
        include: { security: true },
      }));

    const isUpdaterAdmin = user?.isAdmin === true;
    if (!currentShare.creatorId && !isUpdaterAdmin) {
      throw new ForbiddenException(this.i18n.t("share.anonymousNoUpdate"));
    }

    if (
      body.security?.password &&
      currentShare.security?.restrictToRecipients
    ) {
      throw new BadRequestException(
        "Cannot set a password on a share restricted to recipients.",
      );
    }

    let expirationDate: Date | undefined;
    if (body.expiration !== undefined) {
      expirationDate = this.parseExpiration(body.expiration);
      if (!user?.isAdmin) {
        this.validateExpiration(expirationDate);
      }
    }

    const data: Prisma.ShareUpdateInput = {
      name: body.name !== undefined ? body.name || null : undefined,
      description:
        body.description !== undefined ? body.description || null : undefined,
      expiration: expirationDate,
    };

    await this.prisma.share.update({
      where: { id: shareId },
      data,
    });

    if (body.security) {
      await this.updateSecurity(shareId, body, currentShare.security);
    }

    const updatedShare = await this.prisma.share.findUnique({
      where: { id: shareId },
      include: { creator: true, files: true, recipients: true, security: true },
    });

    return this.transformShare(updatedShare);
  }

  private async updateSecurity(
    shareId: string,
    body: UpdateShareDTO,
    currentSecurity?: ShareSecurity,
  ) {
    const nextPassword = body.security.removePassword
      ? null
      : body.security.password
        ? await argon.hash(body.security.password)
        : currentSecurity?.password;
    const nextMaxViews =
      body.security.maxViews !== undefined
        ? body.security.maxViews
        : currentSecurity?.maxViews;
    const isRestricted = !!currentSecurity?.restrictToRecipients;

    if (!nextPassword && !nextMaxViews && !isRestricted) {
      if (currentSecurity) {
        await this.prisma.shareSecurity.deleteMany({ where: { shareId } });
      }
      return;
    }

    await retryOnUniqueConflict(() =>
      this.prisma.shareSecurity.upsert({
        where: { shareId },
        create: {
          shareId,
          password: nextPassword,
          maxViews: nextMaxViews,
        },
        update: {
          password: nextPassword,
          maxViews: nextMaxViews,
        },
      }),
    );
  }

  async isShareCompleted(id: string) {
    return (await this.prisma.share.findUnique({ where: { id } })).uploadLocked;
  }

  async getReceivedShares(userId: string) {
    return this.prisma.shareUserRecipient.findMany({
      where: { userId },
      select: {
        id: true,
        share: {
          select: {
            id: true,
            name: true,
            expiration: true,
            creator: {
              select: {
                username: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  private transformShare(share: any) {
    return {
      ...share,
      size:
        share.files?.reduce((acc, file) => acc + parseInt(file.size), 0) ?? 0,
      recipients: share.recipients?.map((recipient) => recipient.email) ?? [],
      security: {
        maxViews: share.security?.maxViews,
        passwordProtected: !!share.security?.password,
        restrictToRecipients: !!share.security?.restrictToRecipients,
      },
    };
  }

  private parseExpiration(expiration: string) {
    if (expiration === "never") return moment(0).toDate();

    if (
      /^\d+-(minute|hour|day|week|month|year|minutes|hours|days|weeks|months|years)$/.test(
        expiration,
      )
    ) {
      return parseRelativeDateToAbsolute(expiration);
    }

    const absoluteExpiration = moment(expiration, moment.ISO_8601, true);
    if (absoluteExpiration.isValid()) return absoluteExpiration.toDate();

    throw new BadRequestException(this.i18n.t("share.invalidExpiration"));
  }

  private validateExpiration(expiration: Date) {
    const expiresNever = moment(expiration).isSame(0);
    const maxExpiration = this.config.get("share.maxExpiration");

    if (
      maxExpiration.value !== 0 &&
      (expiresNever ||
        expiration >
          moment().add(maxExpiration.value, maxExpiration.unit).toDate())
    ) {
      throw new BadRequestException(this.i18n.t("share.maxExpirationExceeded"));
    }
  }

  async isShareIdAvailable(id: string) {
    const share = await this.prisma.share.findUnique({ where: { id } });
    return { isAvailable: !share };
  }

  async handleViewCount(id: string, maxViews?: number) {
    // A single conditional update, so the limit holds under concurrent
    // requests without keeping a transaction open. The counter stops at the
    // INT max so it never overflows the column.
    const { count } = await this.prisma.share.updateMany({
      where: {
        id,
        views: { lt: maxViews ? Math.min(maxViews, MAX_INT32) : MAX_INT32 },
      },
      data: { views: { increment: 1 } },
    });
    if (count > 0) return;

    const share = await this.prisma.share.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!share) {
      throw new NotFoundException(this.i18n.t("share.notFound"));
    }
    if (!maxViews) return;
    throw new ForbiddenException(
      this.i18n.t("share.maxViewsExceeded"),
      "share_max_views_exceeded",
    );
  }

  async isUserRecipient(
    share: {
      id: string;
      userRecipients: { userId: string }[];
      recipients: { email: string }[];
    },
    user?: User,
  ): Promise<boolean> {
    if (!user) return false;
    if (!this.config.get("share.enableUserRecipients")) return false;

    // Already linked as a recipient of this share.
    const isLinked = share.userRecipients.some((r) => r.userId === user.id);
    if (isLinked) return true;

    // Otherwise, if the user's (account-verified) email matches one of the
    // share's recipients, grant access
    const userEmail = user.email?.toLowerCase();
    const isEmailRecipient =
      !!userEmail &&
      share.recipients.some((r) => r.email.toLowerCase() === userEmail);
    return isEmailRecipient;
  }

  async linkUserRecipient(
    share: {
      id: string;
      userRecipients: { userId: string }[];
      recipients: { email: string }[];
    },
    user?: User,
  ): Promise<void> {
    if (!user) return;
    if (share.userRecipients.some((r) => r.userId === user.id)) return;
    if (!(await this.isUserRecipient(share, user))) return;

    await retryOnUniqueConflict(() =>
      this.prisma.shareUserRecipient.upsert({
        where: { userId_shareId: { userId: user.id, shareId: share.id } },
        create: { userId: user.id, shareId: share.id },
        update: {},
      }),
    );
  }

  async getShareToken(shareId: string, password: string, user?: User) {
    const share = await this.prisma.share.findFirst({
      where: { id: shareId },
      include: {
        security: true,
        userRecipients: { select: { userId: true } },
        recipients: { select: { email: true } },
        reverseShare: true,
      },
    });

    if (!share) throw new NotFoundException(this.i18n.t("share.notFound"));

    const isAdminBypass =
      user?.isAdmin && this.config.get("security.allowAdminAccessAllShares");
    const isCreator = !!user && share.creatorId === user.id;
    if (!isAdminBypass && !isCreator) {
      const isPrivateReverseShare =
        share.reverseShare &&
        !share.reverseShare.publicAccess &&
        share.reverseShare.creatorId !== user?.id;
      if (share.security?.restrictToRecipients || isPrivateReverseShare) {
        const isRecipient = await this.isUserRecipient(share, user);
        if (share.security?.restrictToRecipients && !isRecipient) {
          throw new ForbiddenException(
            this.i18n.t("share.restrictedToRecipients"),
            "share_restricted_to_recipients",
          );
        }
        if (isPrivateReverseShare && !isRecipient) {
          throw new ForbiddenException(
            this.i18n.t("share.privateShare"),
            "private_share",
          );
        }
      }
    }

    if (share.security?.password) {
      if (!password) {
        throw new ForbiddenException(
          this.i18n.t("file.passwordProtected"),
          "share_password_required",
        );
      }

      const isPasswordValid = await argon.verify(
        share.security.password,
        password,
      );
      if (!isPasswordValid) {
        throw new ForbiddenException(
          this.i18n.t("share.wrongPassword"),
          "wrong_password",
        );
      }
    }

    await this.handleViewCount(share.id, share.security?.maxViews);
    return await this.generateShareToken(share);
  }

  async generateShareToken(share: Share & { security?: ShareSecurity }) {
    const { id: shareId, expiration, createdAt, security } = share;

    const tokenPayload = {
      shareId,
      shareCreatedAt: moment(createdAt).unix(),
      sharePasswordSignature: this.getSharePasswordSignature(
        security?.password,
      ),
      iat: moment().unix(),
    };

    const tokenOptions: JwtSignOptions = {
      secret: this.config.get("internal.jwtSecret"),
    };

    if (!moment(expiration).isSame(0)) {
      const diffSeconds = moment(expiration).diff(new Date(), "seconds");
      // Default to a 1 hour token if the share is expired but being viewed by an admin
      tokenOptions.expiresIn = diffSeconds > 0 ? diffSeconds : 3600;
    }

    return this.jwtService.sign(tokenPayload, tokenOptions);
  }

  async verifyShareToken(
    share: Share & { security?: ShareSecurity },
    token: string,
  ) {
    const { expiration, createdAt, security } = share;

    try {
      const claims = this.jwtService.verify(token, {
        secret: this.config.get("internal.jwtSecret"),
        // Ignore expiration if expiration is 0
        ignoreExpiration: moment(expiration).isSame(0),
      });

      return (
        claims.shareId == share.id &&
        claims.shareCreatedAt == moment(createdAt).unix() &&
        (!security?.password ||
          claims.sharePasswordSignature ===
            this.getSharePasswordSignature(security.password))
      );
    } catch {
      return false;
    }
  }

  private getSharePasswordSignature(password?: string) {
    if (!password) return undefined;

    return crypto
      .createHmac("sha512", this.config.get("internal.jwtSecret"))
      .update(password)
      .digest("hex");
  }
}
