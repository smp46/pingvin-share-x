import { IsBoolean } from "class-validator";

export class AnalyticsConsentDTO {
  @IsBoolean()
  enabled: boolean;
}
