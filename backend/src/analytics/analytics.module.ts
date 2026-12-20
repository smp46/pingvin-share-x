import { Module } from "@nestjs/common";
import { AdminNoticeModule } from "src/adminNotice/adminNotice.module";
import { ClamScanModule } from "src/clamscan/clamscan.module";
import { ConfigModule } from "src/config/config.module";
import { PrismaModule } from "src/prisma/prisma.module";
import { AnalyticsController } from "./analytics.controller";
import { AnalyticsService } from "./analytics.service";

@Module({
  imports: [ConfigModule, PrismaModule, ClamScanModule, AdminNoticeModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
