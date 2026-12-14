import { Global, Module } from "@nestjs/common";
import { ApiTokenService } from "src/auth/apiToken.service";
import { ApiTokenController } from "./apiToken.controller";

/**
 * Global so that every `JwtGuard` instance (which lives in the module that
 * declares the protected controller) can resolve `ApiTokenService`.
 */
@Global()
@Module({
  controllers: [ApiTokenController],
  providers: [ApiTokenService],
  exports: [ApiTokenService],
})
export class ApiTokenModule {}
