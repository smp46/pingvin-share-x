import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { User } from "@prisma/client";
import { ApiTokenService } from "src/auth/apiToken.service";
import { GetUser } from "src/auth/decorator/getUser.decorator";
import { CreateApiTokenDTO } from "src/auth/dto/createApiToken.dto";
import { JwtGuard } from "src/auth/guard/jwt.guard";

@Controller("users/me/tokens")
export class ApiTokenController {
  constructor(private readonly apiTokenService: ApiTokenService) {}

  @Get()
  @UseGuards(JwtGuard)
  async list(@GetUser() user: User) {
    return this.apiTokenService.list(user.id);
  }

  @Post()
  @UseGuards(JwtGuard)
  @Throttle({ default: { limit: 10, ttl: 60 * 60 * 1000 } })
  async create(@GetUser() user: User, @Body() dto: CreateApiTokenDTO) {
    if (dto.scopes?.includes("admin") && !user.isAdmin)
      throw new ForbiddenException(
        "Only administrators can create admin tokens",
      );

    const { token, secret } = await this.apiTokenService.create(user.id, {
      name: dto.name,
      scopes: dto.scopes,
      expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
    });

    // `secret` is returned exactly once and never stored in plaintext.
    return { ...token, secret };
  }

  @Delete(":id")
  @HttpCode(204)
  @UseGuards(JwtGuard)
  async revoke(@GetUser() user: User, @Param("id") id: string) {
    const revoked = await this.apiTokenService.revoke(user.id, id);
    if (!revoked) throw new NotFoundException("Token not found");
  }
}
