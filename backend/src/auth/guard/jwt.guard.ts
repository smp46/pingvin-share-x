import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AuthGuard } from "@nestjs/passport";
import { ApiTokenService } from "src/auth/apiToken.service";
import { SCOPES_KEY } from "src/auth/decorator/scopes.decorator";
import { ConfigService } from "src/config/config.service";

@Injectable()
export class JwtGuard extends AuthGuard("jwt") {
  constructor(
    private config: ConfigService,
    private apiTokenService: ApiTokenService,
    private reflector: Reflector,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const header: string | undefined = request.headers?.authorization;

    // Personal API token: `Authorization: Bearer pvx_...`
    if (header?.startsWith("Bearer ")) {
      return this.canActivateWithApiToken(context, header.slice(7).trim());
    }

    try {
      return (await super.canActivate(context)) as boolean;
    } catch {
      return this.config.get("security.allowUnauthenticatedShares");
    }
  }

  private async canActivateWithApiToken(
    context: ExecutionContext,
    secret: string,
  ): Promise<boolean> {
    const request = context.switchToHttp().getRequest();

    if (!secret) throw new UnauthorizedException("Missing API token");

    const validated = await this.apiTokenService.validate(secret, request.ip);
    if (!validated)
      throw new UnauthorizedException("Invalid or expired API token");

    const required =
      this.reflector.getAllAndOverride<string[]>(SCOPES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    if (
      required.length &&
      !ApiTokenService.hasScopes(validated.token, required)
    ) {
      throw new ForbiddenException(
        `API token is missing required scope: ${required.join(", ")}`,
      );
    }

    request.user = validated.user;
    request.apiToken = validated.token;
    return true;
  }
}
