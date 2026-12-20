import { Module } from "@nestjs/common";
import { FileModule } from "src/file/file.module";
import { ReverseShareModule } from "src/reverseShare/reverseShare.module";
import { JobsService } from "./jobs.service";
import { AnalyticsModule } from "../analytics/analytics.module";
import { ConfigModule } from "../config/config.module";

@Module({
  imports: [FileModule, ReverseShareModule, ConfigModule, AnalyticsModule],
  providers: [JobsService],
})
export class JobsModule {}
