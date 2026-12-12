import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from "@nestjs/common";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library";
import * as archiver from "archiver";
import { once } from "events";
import * as moment from "moment";
import { I18nService } from "nestjs-i18n";
import { Readable } from "stream";
import { ConfigService } from "src/config/config.service";
import { FileService } from "src/file/file.service";
import { PrismaService } from "src/prisma/prisma.service";
import { parseRelativeDateToAbsolute } from "src/utils/date.util";
import { CreateReverseShareDTO } from "./dto/createReverseShare.dto";
import {
  getZipFolderName,
  getZipSkipReasons,
  toSafeZipPath,
  toSingleLine,
  zipShareInclude,
} from "./reverseShareZip.util";

@Injectable()
export class ReverseShareService {
  private readonly logger = new Logger(ReverseShareService.name);

  constructor(
    private config: ConfigService,
    private prisma: PrismaService,
    private fileService: FileService,
    private readonly i18n: I18nService,
  ) {}

  async create(data: CreateReverseShareDTO, creatorId: string) {
    // Parse date string to date
    const expirationDate = moment()
      .add(
        data.shareExpiration.split("-")[0],
        data.shareExpiration.split(
          "-",
        )[1] as moment.unitOfTime.DurationConstructor,
      )
      .toDate();

    const creator = await this.prisma.user.findUnique({
      where: { id: creatorId },
    });
    if (!creator)
      throw new BadRequestException(this.i18n.t("auth.userNotFound"));

    if (creator.allowCreateReverseShares === false) {
      throw new ForbiddenException(
        this.i18n.t("reverseShare.notAllowedToCreate"),
      );
    }

    if (creator.maxReverseShares != null && creator.maxReverseShares > 0) {
      const activeReverseSharesCount = await this.prisma.reverseShare.count({
        where: {
          creatorId,
          shareExpiration: { gt: new Date() },
        },
      });
      if (activeReverseSharesCount >= creator.maxReverseShares) {
        throw new BadRequestException(
          this.i18n.t("reverseShare.maxReverseSharesExceeded", {
            args: { max: creator.maxReverseShares },
          }),
        );
      }
    }

    const parsedExpiration = parseRelativeDateToAbsolute(data.shareExpiration);
    const maxExpiration = this.config.get("share.maxExpiration");
    if (
      !creator?.isAdmin &&
      maxExpiration.value !== 0 &&
      parsedExpiration >
        moment().add(maxExpiration.value, maxExpiration.unit).toDate()
    ) {
      throw new BadRequestException(this.i18n.t("share.maxExpirationExceeded"));
    }
    const userMaxShareSize = creator?.shareSizeLimit
      ? parseInt(creator.shareSizeLimit)
      : parseInt(this.config.get("share.maxSize"));

    if (userMaxShareSize < parseInt(data.maxShareSize))
      throw new BadRequestException(
        this.i18n.t("reverseShare.maxShareSizeExceeded", {
          args: { maxSize: userMaxShareSize },
        }),
      );

    if (data.token) {
      if (!(await this.isReverseShareTokenAvailable(data.token)).isAvailable) {
        throw new BadRequestException(this.i18n.t("reverseShare.tokenInUse"));
      }
    }

    try {
      const reverseShare = await this.prisma.reverseShare.create({
        data: {
          token: data.token || undefined,
          shareExpiration: expirationDate,
          remainingUses: data.maxUseCount,
          maxShareSize: data.maxShareSize,
          sendEmailNotification: data.sendEmailNotification,
          simplified: data.simplified,
          // Easy upload is an option of the simple mode
          easyUpload: data.simplified && data.easyUpload === true,
          publicAccess: data.publicAccess,
          creatorId,
        },
      });

      return reverseShare.token;
    } catch (e) {
      if (e instanceof PrismaClientKnownRequestError && e.code === "P2002") {
        throw new BadRequestException(this.i18n.t("reverseShare.tokenInUse"));
      }
      throw e;
    }
  }

  async isReverseShareTokenAvailable(token: string) {
    const reverseShare = await this.prisma.reverseShare.findUnique({
      where: { token },
    });
    return { isAvailable: !reverseShare };
  }

  async getByToken(reverseShareToken?: string) {
    if (!reverseShareToken) return null;

    const reverseShare = await this.prisma.reverseShare.findUnique({
      where: { token: reverseShareToken },
      include: { creator: true },
    });

    return reverseShare;
  }

  async getById(id: string) {
    return await this.prisma.reverseShare.findUnique({ where: { id } });
  }

  async getAllByUser(userId: string) {
    const reverseShares = await this.prisma.reverseShare.findMany({
      where: {
        creatorId: userId,
        shareExpiration: { gt: new Date() },
      },
      orderBy: {
        shareExpiration: "desc",
      },
      include: {
        shares: { include: { creator: true, ...zipShareInclude } },
      },
    });

    return reverseShares.map((reverseShare) => ({
      ...reverseShare,
      downloadableShares: reverseShare.shares.filter(
        (share) => getZipSkipReasons(share).length === 0,
      ).length,
      // Only needed to count the downloadable shares
      shares: reverseShare.shares.map(
        ({ files: _files, security: _security, ...share }) => share,
      ),
    }));
  }

  async isValid(reverseShareToken: string) {
    const reverseShare = await this.prisma.reverseShare.findUnique({
      where: { token: reverseShareToken },
    });

    if (!reverseShare) return false;

    const isExpired = new Date() > reverseShare.shareExpiration;
    const remainingUsesExceeded = reverseShare.remainingUses <= 0;

    return !(isExpired || remainingUsesExceeded);
  }

  /**
   * Streams a zip with the files of all shares of a reverse share. Everything
   * that can't be included is listed in SKIPPED.txt.
   */
  async getZip(id: string): Promise<Readable> {
    const shares = await this.prisma.share.findMany({
      where: { reverseShareId: id },
      orderBy: { createdAt: "asc" },
      include: zipShareInclude,
    });

    const archive = archiver("zip", {
      zlib: { level: parseInt(this.config.get("share.zipCompressionLevel")) },
    });

    const addFiles = async () => {
      const skipped: string[] = [];

      for (const share of shares) {
        const shareLabel = this.i18n.t("reverseShare.zipSkippedShare", {
          args: { name: toSingleLine(share.name || share.id), id: share.id },
        });

        const reasons = getZipSkipReasons(share);
        if (reasons.length > 0) {
          const lines = reasons.map((reason): string => this.i18n.t(reason));
          if (share.removedReason)
            lines.push(toSingleLine(share.removedReason));
          skipped.push(this.formatSkipped(shareLabel, lines));
          continue;
        }

        for (const file of share.files) {
          // The client canceled the download
          if (archive.destroyed) return;

          let stream: Readable;
          try {
            stream = (await this.fileService.get(share.id, file.id)).file;
            await this.waitUntilReadable(stream);
          } catch (error) {
            this.logger.error(
              `Failed to read file ${file.id} of share ${share.id}`,
              error,
            );
            skipped.push(
              this.formatSkipped(`${shareLabel}, ${toSingleLine(file.name)}`, [
                this.i18n.t("reverseShare.zipSkippedUnreadable"),
              ]),
            );
            continue;
          }

          await this.appendToArchive(
            archive,
            stream,
            `${getZipFolderName(share)}/${toSafeZipPath(file.name)}`,
          );
        }
      }

      if (skipped.length > 0) {
        archive.append(
          [this.i18n.t("reverseShare.zipSkippedIntro"), ...skipped].join(
            "\n\n",
          ) + "\n",
          { name: "SKIPPED.txt" },
        );
      }

      await archive.finalize();
    };

    addFiles().catch((error) => {
      if (archive.destroyed) return;
      this.logger.error(`Failed to create zip for reverse share ${id}`, error);
      // Fail the download instead of sending a zip with a damaged file
      archive.destroy(error);
    });

    return archive;
  }

  private formatSkipped(label: string, reasons: string[]) {
    return [label, ...reasons.map((reason) => `  - ${reason}`)].join("\n");
  }

  /**
   * Local files are opened lazily, so a missing file only fails once the stream
   * is read. Empty files may end without ever becoming readable.
   */
  private async waitUntilReadable(stream: Readable) {
    const abortController = new AbortController();
    const { signal } = abortController;

    try {
      await Promise.race([
        once(stream, "readable", { signal }),
        once(stream, "end", { signal }),
      ]);
    } finally {
      abortController.abort();
    }
  }

  /** Resolves as soon as the file has been written to the archive */
  private async appendToArchive(
    archive: archiver.Archiver,
    stream: Readable,
    name: string,
  ) {
    const abortController = new AbortController();
    const { signal } = abortController;

    try {
      const added = once(archive, "entry", { signal });
      const failed = once(stream, "error", { signal }).then(([error]) => {
        throw error;
      });
      const canceled = once(archive, "close", { signal }).then(() => {
        throw new Error("The download was canceled");
      });

      archive.append(stream, { name });
      await Promise.race([added, failed, canceled]);
    } finally {
      abortController.abort();
      stream.destroy();
    }
  }

  async remove(id: string) {
    await this.prisma.share.updateMany({
      where: { reverseShareId: id },
      data: {
        reverseShareId: null,
        expiration: new Date(),
      },
    });

    await this.prisma.reverseShare.delete({ where: { id } });
  }
}
