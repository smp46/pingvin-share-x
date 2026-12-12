import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/library";
import * as moment from "moment";
import { I18nService } from "nestjs-i18n";
import { ConfigService } from "src/config/config.service";
import { FileService } from "src/file/file.service";
import { PrismaService } from "src/prisma/prisma.service";
import { parseRelativeDateToAbsolute } from "src/utils/date.util";
import { CreateReverseShareDTO } from "./dto/createReverseShare.dto";

@Injectable()
export class ReverseShareService {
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

  async getAllByUser(userId: string) {
    const reverseShares = await this.prisma.reverseShare.findMany({
      where: {
        creatorId: userId,
        shareExpiration: { gt: new Date() },
      },
      orderBy: {
        shareExpiration: "desc",
      },
      include: { shares: { include: { creator: true } } },
    });

    return reverseShares;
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
