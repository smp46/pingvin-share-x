// Pure payload helpers. No I/O, no Nest imports, so tests need no DB.

// Bump `CONSENT` only when a new data category is added. A bump needs a NEW
// admin notice id (`analytics-consent-v2`), never reuse v1: AdminNoticeDismissal
// is keyed by noticeId, so a reused id stays dismissed and nobody is re-asked.
export const CONSENT_VERSION = 1;
export const SCHEMA_VERSION = 1;

export const VERSION_REGEX =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export type CountBucket =
  | "0"
  | "1"
  | "2-5"
  | "6-10"
  | "11-50"
  | "51-200"
  | "201-1000"
  | "1000+";

export type StorageBucket = "<1GB" | "1-10GB" | "10-100GB" | "100GB-1TB" | ">1TB";

export type AnalyticsPayloadV1 = {
  uuid: string;
  schema: 1;
  consent: 1;
  version: string;
  install: "docker" | "other";
  arch: "x64" | "arm64" | "other";
  database: "sqlite" | "postgres";
  config_source: "ui" | "yaml";
  clamav: boolean;
  config: Record<string, boolean>;
  users: CountBucket;
  totp_users: CountBucket;
  active_shares: CountBucket;
  active_reverse_shares: CountBucket;
  storage_used: StorageBucket;
};

export const FIXED_PAYLOAD_KEYS: (keyof AnalyticsPayloadV1)[] = [
  "uuid",
  "schema",
  "consent",
  "version",
  "install",
  "arch",
  "database",
  "config_source",
  "clamav",
  "config",
  "users",
  "totp_users",
  "active_shares",
  "active_reverse_shares",
  "storage_used",
];

export const COUNT_BUCKETS: CountBucket[] = [
  "0",
  "1",
  "2-5",
  "6-10",
  "11-50",
  "51-200",
  "201-1000",
  "1000+",
];
export const STORAGE_BUCKETS: StorageBucket[] = [
  "<1GB",
  "1-10GB",
  "10-100GB",
  "100GB-1TB",
  ">1TB",
];

export const CONFIG_MAP_EXCLUDED_CATEGORIES = [
  "internal",
  "initUser",
  "analytics",
];

export function bucket(n: number): CountBucket {
  if (n <= 0) return "0";
  if (n === 1) return "1";
  if (n <= 5) return "2-5";
  if (n <= 10) return "6-10";
  if (n <= 50) return "11-50";
  if (n <= 200) return "51-200";
  if (n <= 1000) return "201-1000";
  return "1000+";
}

const GB = 1024n ** 3n;

export function storageBucket(bytes: bigint): StorageBucket {
  if (bytes < GB) return "<1GB";
  if (bytes < 10n * GB) return "1-10GB";
  if (bytes < 100n * GB) return "10-100GB";
  if (bytes <= 1024n * GB) return "100GB-1TB";
  return ">1TB";
}

/** Sums File.size strings (Prisma column is String). Invalid values count as 0. */
export function sumSizes(sizes: string[]): bigint {
  let total = 0n;
  for (const s of sizes) {
    try {
      total += BigInt(s);
    } catch {
      // ignore malformed size
    }
  }
  return total;
}

export type ConfigRow = {
  category: string;
  name: string;
  value: string | null;
  defaultValue: string | null;
};

/**
 * One bool per config variable: true = value differs from default.
 * Never emits value or defaultValue content.
 */
export function buildConfigMap(rows: ConfigRow[]): Record<string, boolean> {
  const map: Record<string, boolean> = {};
  for (const row of rows) {
    if (CONFIG_MAP_EXCLUDED_CATEGORIES.includes(row.category)) continue;
    map[`${row.category}.${row.name}`] =
      row.value !== null &&
      row.value !== undefined &&
      row.value !== row.defaultValue;
  }
  return map;
}

export function resolveInstall(nodeEnv: string | undefined): "docker" | "other" {
  return nodeEnv === "docker" ? "docker" : "other";
}

export function resolveArch(arch: string): "x64" | "arm64" | "other" {
  return arch === "x64" || arch === "arm64" ? arch : "other";
}

export function resolveDatabase(url: string): "sqlite" | "postgres" {
  return /^postgres(ql)?:/i.test(url) ? "postgres" : "sqlite";
}

export function resolveVersion(raw: string | undefined): string {
  return raw && VERSION_REGEX.test(raw) ? raw : "0.0.0-unknown";
}

// sendOffsetMinutes: random int 0..95 times 15, so every value hits a 15-minute cron tick.
export function offsetFromRandomInt(n: number): number {
  return n * 15;
}

export type SendGateState = {
  enabled: boolean;
  consentVersion: number;
  lastSentAt: Date | null;
  sendOffsetMinutes: number | null;
};

export function shouldSendNow(
  state: SendGateState,
  now: Date,
  disabledByEnv: boolean,
): boolean {
  if (disabledByEnv) return false;
  if (!state.enabled) return false;
  if (state.consentVersion < CONSENT_VERSION) return false;
  if (state.sendOffsetMinutes === null || state.sendOffsetMinutes === undefined)
    return false;
  if (
    state.lastSentAt &&
    now.getTime() - state.lastSentAt.getTime() < 23 * 60 * 60 * 1000
  )
    return false;
  const minuteOfDay = now.getUTCHours() * 60 + now.getUTCMinutes();
  return minuteOfDay >= state.sendOffsetMinutes;
}
