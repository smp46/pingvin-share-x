import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import * as crypto from "crypto";
import { AdminNoticeService } from "src/adminNotice/adminNotice.service";
import { ClamScanService } from "src/clamscan/clamscan.service";
import { ConfigService } from "src/config/config.service";
import { PrismaService } from "src/prisma/prisma.service";
import {
  ANALYTICS_DISABLED,
  ANALYTICS_LOG_ONLY,
  ANALYTICS_URL,
  DATABASE_URL,
} from "../constants";
import {
  AnalyticsPayloadV1,
  CONSENT_VERSION,
  SCHEMA_VERSION,
  bucket,
  buildConfigMap,
  offsetFromRandomInt,
  resolveArch,
  resolveDatabase,
  resolveInstall,
  resolveVersion,
  shouldSendNow,
  storageBucket,
  sumSizes,
} from "./analytics.payload";

export type ConsentSource = "ui" | "config" | "yaml";

export const ANALYTICS_NOTICE_ID = "analytics-consent-v1";
const PREVIEW_UUID = "00000000-0000-0000-0000-000000000000";

@Injectable()
export class AnalyticsService implements OnModuleInit {
  private readonly logger = new Logger(AnalyticsService.name);

  // Overridable in tests.
  protected disabledByEnv = ANALYTICS_DISABLED;
  protected logOnly = ANALYTICS_LOG_ONLY;
  protected url = ANALYTICS_URL;

  private mirroring = false;

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private clamScan: ClamScanService,
    private adminNotice: AdminNoticeService,
  ) {}

  async onModuleInit() {
    // Config page toggle -> same code path as consent endpoint (D2).
    this.config.on("update", (key: string, value: unknown) => {
      if (key !== "analytics.enabled" || this.mirroring) return;
      const enabled = value === true || value === "true";
      this.setConsent(enabled, "config").catch((e) =>
        this.logger.debug(`Config sync failed: ${e?.message}`),
      );
    });

    // YAML boot sync (D11). Boot "update" events fired before we existed.
    if (!this.config.isEditAllowed()) {
      const yamlValue = this.config.getYamlValue("analytics", "enabled");
      if (yamlValue === undefined || yamlValue === null) {
        await this.forceOff();
      } else {
        await this.setConsent(
          yamlValue === true || yamlValue === "true",
          "yaml",
        );
      }
    }
  }

  async getState() {
    return this.prisma.analyticsState.upsert({
      where: { id: 1 },
      update: {},
      create: { id: 1 },
    });
  }

  /** YAML key omitted: off, no ID, decidedAt untouched. */
  private async forceOff() {
    await this.getState();
    await this.prisma.analyticsState.update({
      where: { id: 1 },
      data: { enabled: false, instanceId: null, lastPayload: null },
    });
  }

  async setConsent(enabled: boolean, source: ConsentSource) {
    const state = await this.getState();

    if (enabled) {
      await this.prisma.analyticsState.update({
        where: { id: 1 },
        data: {
          enabled: true,
          decidedAt: new Date(),
          consentVersion: CONSENT_VERSION,
          instanceId: state.instanceId ?? crypto.randomUUID(),
          sendOffsetMinutes:
            state.sendOffsetMinutes ??
            offsetFromRandomInt(crypto.randomInt(0, 96)),
        },
      });
    } else {
      await this.prisma.analyticsState.update({
        where: { id: 1 },
        data: {
          enabled: false,
          decidedAt: new Date(),
          instanceId: null,
          lastPayload: null,
        },
      });
    }

    if (source !== "config" && this.config.isEditAllowed()) {
      this.mirroring = true;
      try {
        await this.config.update("analytics.enabled", enabled);
      } catch (e) {
        this.logger.debug(`Config mirror failed: ${e?.message}`);
      } finally {
        this.mirroring = false;
      }
    }

    try {
      await this.adminNotice.dismissNotice(ANALYTICS_NOTICE_ID);
    } catch (e) {
      this.logger.debug(`Notice dismiss failed: ${e?.message}`);
    }
  }

  async buildPayload(uuid?: string | null): Promise<AnalyticsPayloadV1> {
    const now = new Date();
    const [users, totpUsers, shares, reverseShares, files, clamav] =
      await Promise.all([
        this.prisma.user.count(),
        // totpVerified = TOTP setup completed and enforced at login.
        this.prisma.user.count({ where: { totpVerified: true } }),
        this.prisma.share.count({
          where: {
            OR: [{ expiration: { gt: now } }, { expiration: new Date(0) }],
          },
        }),
        // Same rule as ReverseShareService.isValid: not expired and uses left.
        this.prisma.reverseShare.count({
          where: { shareExpiration: { gt: now }, remainingUses: { gt: 0 } },
        }),
        this.prisma.file.findMany({ select: { size: true } }),
        this.clamScan.isAvailable(),
      ]);

    return {
      uuid: uuid ?? PREVIEW_UUID,
      schema: SCHEMA_VERSION as 1,
      consent: CONSENT_VERSION as 1,
      version: resolveVersion(
        process.env.VERSION || process.env.npm_package_version,
      ),
      install: resolveInstall(process.env.NODE_ENV),
      arch: resolveArch(process.arch),
      database: resolveDatabase(DATABASE_URL),
      config_source: this.config.isEditAllowed() ? "ui" : "yaml",
      clamav,
      config: buildConfigMap(this.config.getAnalyticsConfigRows()),
      users: bucket(users),
      totp_users: bucket(totpUsers),
      active_shares: bucket(shares),
      active_reverse_shares: bucket(reverseShares),
      storage_used: storageBucket(sumSizes(files.map((f) => f.size))),
    };
  }

  async preview() {
    const state = await this.getState();
    return this.buildPayload(state.instanceId);
  }

  async status() {
    const state = await this.getState();
    return {
      enabled: state.enabled,
      decided: state.decidedAt !== null,
      disabledByEnv: this.disabledByEnv,
      logOnly: this.logOnly,
      configSource: this.config.isEditAllowed() ? "ui" : "yaml",
      lastSentAt: state.lastSentAt,
    };
  }

  async maybeSend(now: Date = new Date()) {
    if (this.disabledByEnv) return;
    const state = await this.getState();
    if (!shouldSendNow(state, now, this.disabledByEnv)) return;
    if (!state.instanceId) return;

    const instanceId = state.instanceId;
    const payload = await this.buildPayload(instanceId);
    const body = JSON.stringify(payload);

    // Opt-out may have happened while the payload was being built.
    const fresh = await this.getState();
    if (
      !fresh.enabled ||
      fresh.instanceId !== instanceId ||
      !this.isConfigEnabled()
    ) {
      return;
    }

    if (this.logOnly) {
      this.logger.log(`Analytics (log-only, not sent): ${body}`);
    } else {
      try {
        const res = await fetch(this.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) {
          this.logger.debug(`Analytics send rejected: ${res.status}`);
        }
      } catch (e) {
        // Attempt is still recorded below: no retry until next day.
        this.logger.debug(`Analytics send failed: ${e?.message}`);
      }
    }

    // Conditional write: never resurrects data after an opt-out.
    await this.prisma.analyticsState.updateMany({
      where: { id: 1, enabled: true, instanceId },
      data: { lastSentAt: now, lastPayload: body },
    });
  }

  private isConfigEnabled(): boolean {
    const v = this.config.get("analytics.enabled");
    return v === true || v === "true";
  }
}
