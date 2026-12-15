import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Throttle } from "@nestjs/throttler";
import { Share, ShareSecurity, User } from "@prisma/client";
import { Request, Response } from "express";
import * as moment from "moment";
import { GetUser } from "src/auth/decorator/getUser.decorator";
import { AdministratorGuard } from "src/auth/guard/isAdmin.guard";
import { JwtGuard } from "src/auth/guard/jwt.guard";
import { ConfigService } from "src/config/config.service";
import { AdminShareDTO } from "./dto/adminShare.dto";
import { CreateShareDTO } from "./dto/createShare.dto";
import { MyShareDTO } from "./dto/myShare.dto";
import { ReceivedShareDTO } from "./dto/receivedShare.dto";
import { ShareDTO } from "./dto/share.dto";
import { ShareMetaDataDTO } from "./dto/shareMetaData.dto";
import { SharePasswordDto } from "./dto/sharePassword.dto";
import { UpdateShareDTO } from "./dto/updateShare.dto";
import { GetShare } from "./decorator/getShare.decorator";
import { CreateShareGuard } from "./guard/createShare.guard";
import { ShareOwnerGuard } from "./guard/shareOwner.guard";
import { StrictShareOwnerGuard } from "./guard/strictShareOwner.guard";
import { RegisteredShareOwnerGuard } from "./guard/registeredShareOwner.guard";
import { RevertShareCompletionGuard } from "./guard/revertShareCompletion.guard";
import { ReceivedSharesGuard } from "./guard/receivedShares.guard";
import { ShareSecurityGuard } from "./guard/shareSecurity.guard";
import { ShareTokenSecurity } from "./guard/shareTokenSecurity.guard";
import { IdValidation } from "./guard/shareIdValidation.guard";
import { ShareService } from "./share.service";
import { CompletedShareDTO } from "./dto/shareComplete.dto";
@Controller("shares")
export class ShareController {
  constructor(
    private shareService: ShareService,
    private jwtService: JwtService,
    private config: ConfigService,
  ) {}

  @Get("all")
  @UseGuards(JwtGuard, AdministratorGuard)
  async getAllShares() {
    return new AdminShareDTO().fromList(await this.shareService.getShares());
  }

  @Get()
  @UseGuards(JwtGuard)
  async getMyShares(@GetUser() user: User) {
    return new MyShareDTO().fromList(
      await this.shareService.getSharesByUser(user.id),
    );
  }

  @Get("received")
  @UseGuards(ReceivedSharesGuard)
  async getReceivedShares(@GetUser() user: User) {
    return new ReceivedShareDTO().fromList(
      await this.shareService.getReceivedShares(user.id),
    );
  }

  @Get(":id")
  @UseGuards(IdValidation, ShareSecurityGuard)
  async get(@Param("id") id: string) {
    return new ShareDTO().from(await this.shareService.get(id));
  }

  @Get(":id/from-owner")
  @UseGuards(IdValidation, RegisteredShareOwnerGuard)
  async getFromOwner(@Param("id") id: string) {
    return new ShareDTO().from(await this.shareService.get(id));
  }

  @Get(":id/metaData")
  @UseGuards(IdValidation, ShareSecurityGuard)
  async getMetaData(@Param("id") id: string) {
    return new ShareMetaDataDTO().from(await this.shareService.getMetaData(id));
  }

  @Post()
  @UseGuards(CreateShareGuard)
  async create(
    @Body() body: CreateShareDTO,
    @Req() request: Request,
    @GetUser() user: User,
  ) {
    const { reverse_share_token } = request.cookies;
    return new ShareDTO().from(
      await this.shareService.create(body, user, reverse_share_token),
    );
  }

  @Patch(":id")
  @UseGuards(IdValidation, ShareOwnerGuard)
  async update(
    @Param("id") id: string,
    @Body() body: UpdateShareDTO,
    @GetShare() share: Share & { security?: ShareSecurity },
    @GetUser() user: User,
  ) {
    return new MyShareDTO().from(
      await this.shareService.update(id, body, user, share),
    );
  }

  @Post(":id/complete")
  @HttpCode(202)
  @UseGuards(IdValidation, CreateShareGuard, StrictShareOwnerGuard)
  async complete(@Param("id") id: string, @Req() request: Request) {
    const { reverse_share_token } = request.cookies;
    return new CompletedShareDTO().from(
      await this.shareService.complete(id, reverse_share_token),
    );
  }

  @Delete(":id/complete")
  @UseGuards(IdValidation, RevertShareCompletionGuard)
  async revertComplete(@Param("id") id: string) {
    return new ShareDTO().from(await this.shareService.revertComplete(id));
  }

  @Delete(":id")
  @UseGuards(IdValidation, ShareOwnerGuard)
  async remove(@Param("id") id: string, @GetUser() user: User) {
    const isDeleterAdmin = user?.isAdmin === true;
    await this.shareService.remove(id, isDeleterAdmin);
  }

  @Post(":id/expire")
  @HttpCode(200)
  @UseGuards(IdValidation, ShareOwnerGuard)
  async expire(@Param("id") id: string) {
    await this.shareService.expire(id);
  }

  @Throttle({
    default: {
      limit: 10,
      ttl: 60 * 1000,
    },
  })
  @Get("isShareIdAvailable/:id")
  async isShareIdAvailable(@Param("id") id: string) {
    return this.shareService.isShareIdAvailable(id);
  }

  @HttpCode(200)
  @Throttle({
    default: {
      limit: 20,
      ttl: 5 * 60 * 1000,
    },
  })
  @UseGuards(IdValidation, ShareTokenSecurity)
  @Post(":id/token")
  async getShareToken(
    @Param("id") id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: SharePasswordDto,
    @GetUser() user: User,
  ) {
    const token = await this.shareService.getShareToken(
      id,
      body?.password,
      user,
    );

    this.clearShareTokenCookies(request, response);
    response.cookie(`share_${id}_token`, token, {
      path: "/",
      httpOnly: true,
    });

    return { token };
  }

  /**
   * Keeps the 10 most recent share token cookies and deletes the rest and all expired ones
   */
  private clearShareTokenCookies(request: Request, response: Response) {
    const shareTokenCookies = Object.entries(request.cookies)
      .filter(([key]) => key.startsWith("share_") && key.endsWith("_token"))
      .map(([key, value]) => {
        let payload: unknown = null;
        try {
          payload = this.jwtService.decode(value);
        } catch {
          payload = null;
        }
        return { key, payload };
      });

    const now = moment().unix();
    const hasNumericExp = (payload: unknown): payload is { exp: number } =>
      !!payload &&
      typeof payload === "object" &&
      typeof (payload as { exp: unknown }).exp === "number";

    const expiredTokens = shareTokenCookies.filter((cookie) => {
      if (!cookie.payload || typeof cookie.payload !== "object") return true;
      if (!hasNumericExp(cookie.payload)) return false;
      return cookie.payload.exp < now;
    });
    const validTokens = shareTokenCookies.filter(
      (cookie) => hasNumericExp(cookie.payload) && cookie.payload.exp >= now,
    );

    expiredTokens.forEach((cookie) => response.clearCookie(cookie.key));

    if (validTokens.length > 10) {
      validTokens
        .sort(
          (a, b) =>
            (a.payload as { exp: number }).exp -
            (b.payload as { exp: number }).exp,
        )
        .slice(0, -10)
        .forEach((cookie) => response.clearCookie(cookie.key));
    }
  }
}
