import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Res,
  StreamableFile,
  UseGuards,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { User } from "@prisma/client";
import * as contentDisposition from "content-disposition";
import { Response } from "express";
import { I18nService } from "nestjs-i18n";
import { GetUser } from "src/auth/decorator/getUser.decorator";
import { JwtGuard } from "src/auth/guard/jwt.guard";
import { ConfigService } from "src/config/config.service";
import { CreateReverseShareDTO } from "./dto/createReverseShare.dto";
import { ReverseShareDTO } from "./dto/reverseShare.dto";
import { ReverseShareTokenWithShares } from "./dto/reverseShareTokenWithShares";
import { ReverseShareOwnerGuard } from "./guards/reverseShareOwner.guard";
import { ReverseShareService } from "./reverseShare.service";

@Controller("reverseShares")
export class ReverseShareController {
  constructor(
    private reverseShareService: ReverseShareService,
    private config: ConfigService,
    private readonly i18n: I18nService,
  ) {}

  @UseGuards(JwtGuard)
  @Throttle({
    default: {
      limit: 10,
      ttl: 60 * 1000,
    },
  })
  @Get("isReverseShareTokenAvailable/:token")
  async isReverseShareTokenAvailable(@Param("token") token: string) {
    return this.reverseShareService.isReverseShareTokenAvailable(token);
  }

  @Post()
  @UseGuards(JwtGuard)
  async create(@Body() body: CreateReverseShareDTO, @GetUser() user: User) {
    const token = await this.reverseShareService.create(body, user.id);

    const link = `${this.config.get("general.appUrl")}/upload/${token}`;

    return { token, link };
  }

  @Throttle({
    default: {
      limit: 20,
      ttl: 60 * 1000,
    },
  })
  @Get(":reverseShareToken")
  async getByToken(@Param("reverseShareToken") reverseShareToken: string) {
    const isValid = await this.reverseShareService.isValid(reverseShareToken);

    if (!isValid)
      throw new NotFoundException(this.i18n.t("reverseShare.notFound"));

    return new ReverseShareDTO().from(
      await this.reverseShareService.getByToken(reverseShareToken),
    );
  }

  @Get()
  @UseGuards(JwtGuard)
  async getAllByUser(@GetUser() user: User) {
    return new ReverseShareTokenWithShares().fromList(
      await this.reverseShareService.getAllByUser(user.id),
    );
  }

  @Get(":reverseShareId/zip")
  @UseGuards(JwtGuard, ReverseShareOwnerGuard)
  async getZip(
    @Res({ passthrough: true }) res: Response,
    @Param("reverseShareId") id: string,
  ) {
    const { token } = await this.reverseShareService.getById(id);
    const zip = await this.reverseShareService.getZip(id);

    // Close the connection if the zip fails midway. Otherwise the response
    // would end normally and the broken zip would look like a finished download.
    zip.once("error", () => res.destroy());

    res.set({
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition(`${token}.zip`),
    });

    return new StreamableFile(zip);
  }

  @Delete(":reverseShareId")
  @UseGuards(JwtGuard, ReverseShareOwnerGuard)
  async remove(@Param("reverseShareId") id: string) {
    await this.reverseShareService.remove(id);
  }
}
