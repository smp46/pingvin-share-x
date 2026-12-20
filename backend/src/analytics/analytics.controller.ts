import {
  Body,
  ConflictException,
  Controller,
  Get,
  Post,
  UseGuards,
} from "@nestjs/common";
import { AdministratorGuard } from "src/auth/guard/isAdmin.guard";
import { JwtGuard } from "src/auth/guard/jwt.guard";
import { ConfigService } from "src/config/config.service";
import { AnalyticsService } from "./analytics.service";
import { AnalyticsConsentDTO } from "./dto/analyticsConsent.dto";

@Controller("analytics")
@UseGuards(JwtGuard, AdministratorGuard)
export class AnalyticsController {
  constructor(
    private analyticsService: AnalyticsService,
    private config: ConfigService,
  ) {}

  @Get("preview")
  preview() {
    return this.analyticsService.preview();
  }

  @Get("status")
  status() {
    return this.analyticsService.status();
  }

  @Post("consent")
  async consent(@Body() body: AnalyticsConsentDTO) {
    if (!this.config.isEditAllowed())
      throw new ConflictException("set analytics.enabled in config.yaml");
    await this.analyticsService.setConsent(body.enabled, "ui");
    return this.analyticsService.status();
  }
}
