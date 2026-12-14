import { Injectable, Logger } from "@nestjs/common";
import { ApiToken, User } from "@prisma/client";
import * as argon from "argon2";
import { randomBytes } from "crypto";
import { PrismaService } from "src/prisma/prisma.service";

export const API_TOKEN_SECRET_PREFIX = "pvx_";
/** Length of the stored, non-secret prefix used to narrow down lookups. */
const PREFIX_LENGTH = 12;
/** Default scopes for a freshly created token. `admin` is never granted by default. */
export const DEFAULT_SCOPES = ["shares:read", "shares:write"];
export const VALID_SCOPES = ["shares:read", "shares:write", "admin"];

export interface ValidatedApiToken {
  user: User;
  token: ApiToken;
}

export type ApiTokenDTO = Omit<ApiToken, "tokenHash">;

@Injectable()
export class ApiTokenService {
  private readonly logger = new Logger(ApiTokenService.name);

  constructor(private prisma: PrismaService) {}

  private static generateSecret(): string {
    return API_TOKEN_SECRET_PREFIX + randomBytes(32).toString("base64url");
  }

  private static toDTO({ tokenHash, ...rest }: ApiToken): ApiTokenDTO {
    return rest;
  }

  /**
   * Creates a token and returns the plaintext secret exactly once.
   */
  async create(
    userId: string,
    data: { name: string; scopes?: string[]; expiresAt?: Date },
  ): Promise<{ token: ApiTokenDTO; secret: string }> {
    const secret = ApiTokenService.generateSecret();
    const token = await this.prisma.apiToken.create({
      data: {
        name: data.name,
        tokenHash: await argon.hash(secret),
        prefix: secret.slice(0, PREFIX_LENGTH),
        scopes: (data.scopes?.length ? data.scopes : DEFAULT_SCOPES).join(","),
        expiresAt: data.expiresAt ?? null,
        userId,
      },
    });

    return { token: ApiTokenService.toDTO(token), secret };
  }

  async list(userId: string): Promise<ApiTokenDTO[]> {
    const tokens = await this.prisma.apiToken.findMany({
      where: { userId, revokedAt: null },
      orderBy: { createdAt: "desc" },
    });
    return tokens.map(ApiTokenService.toDTO);
  }

  /**
   * Revokes a token. Returns true when a live token was revoked.
   */
  async revoke(userId: string, id: string): Promise<boolean> {
    const { count } = await this.prisma.apiToken.updateMany({
      where: { id, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return count > 0;
  }

  /**
   * Resolves a plaintext secret to its user. Returns null for unknown,
   * revoked, expired tokens or deactivated users.
   */
  async validate(
    secret: string,
    ip?: string,
  ): Promise<ValidatedApiToken | null> {
    if (!secret?.startsWith(API_TOKEN_SECRET_PREFIX)) return null;

    const candidates = await this.prisma.apiToken.findMany({
      where: { prefix: secret.slice(0, PREFIX_LENGTH), revokedAt: null },
      include: { user: true },
    });

    for (const candidate of candidates) {
      if (candidate.expiresAt && candidate.expiresAt.getTime() <= Date.now())
        continue;
      if (!(await argon.verify(candidate.tokenHash, secret))) continue;
      if (!candidate.user.isActivated) return null;

      const { user, ...token } = candidate;
      // Fire and forget: never block the request on bookkeeping.
      this.prisma.apiToken
        .update({
          where: { id: token.id },
          data: { lastUsedAt: new Date(), lastUsedIp: ip ?? null },
        })
        .catch((e) => this.logger.warn(`Could not update token usage: ${e}`));

      return { user, token };
    }

    return null;
  }

  static hasScopes(token: ApiToken, required: string[]): boolean {
    const granted = token.scopes.split(",").map((s) => s.trim());
    return required.every((s) => granted.includes(s));
  }
}
