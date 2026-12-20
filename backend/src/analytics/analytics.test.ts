// Run: npm run test:analytics (node:test via ts-node, no DB, no network).
import * as assert from "node:assert";
import { test } from "node:test";
import { AnalyticsService } from "./analytics.service";
import {
  COUNT_BUCKETS,
  CONSENT_VERSION,
  FIXED_PAYLOAD_KEYS,
  STORAGE_BUCKETS,
  VERSION_REGEX,
  ConfigRow,
  buildConfigMap,
  isGatedConfigKey,
  shouldSendNow,
} from "./analytics.payload";
import { EventEmitter } from "events";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function row(
  category: string,
  name: string,
  value: string | null,
  defaultValue: string | null,
): ConfigRow {
  return { category, name, value, defaultValue };
}

const baseRows: ConfigRow[] = [
  row("internal", "jwtSecret", "SECRET", null),
  row("initUser", "username", "admin", null),
  row("analytics", "enabled", "true", "false"),
  row("appearance", "customCss", "body{color:red}", ""),
  row("general", "appName", "Pingvin Share", "Pingvin Share"),
  row("general", "defaultLanguage", "de-DE", "en-US"),
  row("smtp", "enabled", "true", "false"),
  row("s3", "enabled", null, "false"),
  row("legal", "enabled", "true", "false"),
];

// ---- fakes ----
function makeConfig(rows: ConfigRow[], yaml?: Record<string, any>) {
  const emitter: any = new EventEmitter();
  emitter.rows = rows;
  emitter.yaml = yaml;
  emitter.isEditAllowed = () => emitter.yaml === undefined;
  emitter.getAnalyticsConfigRows = () =>
    emitter.rows.map((r: ConfigRow) => ({ ...r }));
  emitter.getYamlValue = (c: string, n: string) => emitter.yaml?.[c]?.[n];
  emitter.values = { "analytics.enabled": true } as Record<string, any>;
  emitter.get = (key: string) => emitter.values[key];
  emitter.update = async (key: string, value: any) => {
    emitter.values[key] = value;
    emitter.emit("update", key, value);
  };
  return emitter;
}

// Minimal Prisma where evaluator: OR, equality (Date/number/bool/null), gt.
function matches(row: any, where: any): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, cond]: [string, any]) => {
    if (k === "OR") return cond.some((c: any) => matches(row, c));
    const v = row[k];
    if (cond instanceof Date) {
      return v instanceof Date && v.getTime() === cond.getTime();
    }
    if (cond !== null && typeof cond === "object") {
      if ("gt" in cond) {
        const g = cond.gt instanceof Date ? cond.gt.getTime() : cond.gt;
        const x = v instanceof Date ? v.getTime() : v;
        return x > g;
      }
      throw new Error("unsupported where operator");
    }
    return v === cond;
  });
}

function makePrisma(opts: { shares?: any[]; reverseShares?: any[] } = {}) {
  let state: any = {
    id: 1,
    enabled: false,
    instanceId: null,
    consentVersion: 0,
    decidedAt: null,
    sendOffsetMinutes: null,
    lastSentAt: null,
    lastPayload: null,
  };
  const calls: any = { shareWhere: null, reverseWhere: null };
  const shares = opts.shares ?? [];
  const reverseShares = opts.reverseShares ?? [];
  const prisma: any = {
    get state() {
      return state;
    },
    calls,
    analyticsState: {
      upsert: async () => state,
      update: async ({ data }: any) => {
        state = { ...state, ...data };
        return state;
      },
      updateMany: async ({ where, data }: any) => {
        if (!matches(state, where)) return { count: 0 };
        state = { ...state, ...data };
        return { count: 1 };
      },
    },
    user: { count: async ({ where }: any = {}) => (where ? 2 : 7) },
    share: {
      count: async ({ where }: any) => {
        calls.shareWhere = where;
        return shares.filter((s) => matches(s, where)).length;
      },
    },
    reverseShare: {
      count: async ({ where }: any) => {
        calls.reverseWhere = where;
        return reverseShares.filter((r) => matches(r, where)).length;
      },
    },
    file: {
      findMany: async () => [{ size: "1073741824" }, { size: "5368709120" }],
    },
  };
  return prisma;
}

function makeService(
  rows: ConfigRow[] = baseRows,
  yaml?: Record<string, any>,
  prismaOpts?: any,
) {
  const prisma = makePrisma(prismaOpts);
  const config = makeConfig(rows, yaml);
  const notices: string[] = [];
  const svc: any = new AnalyticsService(
    prisma,
    config,
    { isAvailable: async () => true } as any,
    { dismissNotice: async (id: string) => void notices.push(id) } as any,
  );
  return { svc, prisma, config, notices };
}

// ---- tests ----

test("fixed key set equals schema list; fixed fields within enum/regex", async () => {
  const { svc } = makeService();
  const p = await svc.buildPayload("11111111-1111-4111-8111-111111111111");
  assert.deepStrictEqual(Object.keys(p).sort(), [...FIXED_PAYLOAD_KEYS].sort());
  assert.match(p.uuid, UUID_RE);
  assert.strictEqual(p.schema, 1);
  assert.strictEqual(p.consent, 1);
  assert.match(p.version, VERSION_REGEX);
  assert.ok(["docker", "other"].includes(p.install));
  assert.ok(["x64", "arm64", "other"].includes(p.arch));
  assert.ok(["sqlite", "postgres"].includes(p.database));
  assert.ok(["ui", "yaml"].includes(p.config_source));
  assert.strictEqual(typeof p.clamav, "boolean");
  for (const k of [
    "users",
    "totp_users",
    "active_shares",
    "active_reverse_shares",
  ])
    assert.ok(COUNT_BUCKETS.includes(p[k]), k);
  assert.ok(STORAGE_BUCKETS.includes(p.storage_used));
  assert.strictEqual(p.storage_used, "1-10GB");
});

test("config map: only bools, exclusions, customCss included", () => {
  const map = buildConfigMap(baseRows);
  for (const v of Object.values(map)) assert.strictEqual(typeof v, "boolean");
  for (const k of Object.keys(map)) {
    assert.ok(!k.startsWith("internal."), k);
    assert.ok(!k.startsWith("initUser."), k);
    assert.ok(!k.startsWith("analytics."), k);
  }
  assert.strictEqual(map["appearance.customCss"], true);
  // no value content anywhere in serialized map
  const s = JSON.stringify(map);
  for (const secret of ["hunter2", "body{color", "SECRET", "de-DE"])
    assert.ok(!s.includes(secret), secret);
});

test("config map: changed-vs-default", () => {
  const map = buildConfigMap(baseRows);
  assert.strictEqual(map["s3.enabled"], false, "unset (null)");
  assert.strictEqual(map["general.appName"], false, "equal to default");
  assert.strictEqual(map["general.defaultLanguage"], true, "differs");
});

test("config map: child settings of toggles are dropped", () => {
  const gated: [string, string][] = [
    ["s3", "bucketName"],
    ["smtp", "password"],
    ["smtp", "host"],
    ["email", "inviteMessage"],
    ["email", "inviteSubject"],
    ["ldap", "bindPassword"],
    ["legal", "imprintText"],
    ["cache", "redis-url"],
    ["oauth", "github-clientSecret"],
    ["oauth", "oidc-discoveryUri"],
    ["oauth", "discord-limitedGuild"],
    ["oauth", "microsoft-tenant"],
    ["oauth", "allowedHosts"],
    ["oauth", "allowRegistration"],
    ["oauth", "ignoreTotp"],
    ["oauth", "disablePassword"],
    ["security", "minLength"],
    ["security", "requireSpecialCharacter"],
  ];
  const keep: [string, string][] = [
    ["email", "sendHtmlEmails"],
    ["email", "shareRecipientsReplyToCreator"],
    ["s3", "enabled"],
    ["smtp", "enabled"],
    ["ldap", "enabled"],
    ["legal", "enabled"],
    ["oauth", "github-enabled"],
    ["oauth", "oidc-enabled"],
    ["cache", "redis-enabled"],
    ["cache", "ttl"],
    ["share", "maxSize"],
    ["security", "customPasswordPolicy"],
    ["security", "allowRegistration"],
  ];
  const rows = [...gated, ...keep].map(([c, n]) => row(c, n, "x", "y"));
  const map = buildConfigMap(rows);
  for (const [c, n] of gated) {
    assert.ok(!(`${c}.${n}` in map), `${c}.${n}`);
    assert.ok(isGatedConfigKey(c, n), `${c}.${n}`);
  }
  for (const [c, n] of keep)
    assert.strictEqual(map[`${c}.${n}`], true, `${c}.${n}`);
});

test("disabled env: fetch never called, incl. first send", async () => {
  const { svc, prisma } = makeService();
  await svc.setConsent(true, "ui");
  svc.disabledByEnv = true;
  let called = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = (async () => {
    called++;
    return { ok: true } as any;
  }) as any;
  try {
    await svc.maybeSend(new Date("2030-01-01T23:59:00Z"));
    assert.strictEqual(called, 0);
    assert.strictEqual(prisma.state.lastSentAt, null);
    // sanity: enabling env flag path would send
    svc.disabledByEnv = false;
    await svc.maybeSend(new Date("2030-01-01T23:59:00Z"));
    assert.strictEqual(called, 1);
  } finally {
    globalThis.fetch = orig;
  }
});

test("config hook toggles state; disable nulls instanceId", async () => {
  const { svc, prisma, config } = makeService();
  await svc.onModuleInit();
  config.emit("update", "analytics.enabled", true);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(prisma.state.enabled, true);
  assert.match(prisma.state.instanceId, UUID_RE);
  assert.strictEqual(prisma.state.consentVersion, CONSENT_VERSION);
  assert.notStrictEqual(prisma.state.decidedAt, null);

  config.emit("update", "analytics.enabled", "false");
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(prisma.state.enabled, false);
  assert.strictEqual(prisma.state.instanceId, null);
  assert.strictEqual(prisma.state.lastPayload, null);
});

test("consent via ui mirrors to config without loop; dismisses notice", async () => {
  const { svc, prisma, config, notices } = makeService();
  await svc.onModuleInit();
  let sets = 0;
  const origUpdate = config.update;
  config.update = async (k: string, v: any) => {
    sets++;
    return origUpdate(k, v);
  };
  await svc.setConsent(true, "ui");
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(sets, 1);
  assert.strictEqual(prisma.state.enabled, true);
  assert.ok(notices.includes("analytics-consent-v1"));
});

test("YAML value reflected in config map (in-memory source)", async () => {
  const rows = [row("general", "defaultLanguage", "fr-FR", "en-US")];
  const { svc } = makeService(rows, { general: { defaultLanguage: "fr-FR" } });
  const p = await svc.buildPayload("u");
  assert.strictEqual(p.config["general.defaultLanguage"], true);
  assert.strictEqual(p.config_source, "yaml");
});

test("YAML omitted analytics.enabled -> enabled=false, no id, decidedAt untouched", async () => {
  const { svc, prisma } = makeService(baseRows, { general: {} });
  await svc.setConsent(true, "ui"); // simulate stuck-on state from earlier
  const decidedBefore = prisma.state.decidedAt;
  assert.notStrictEqual(decidedBefore, null);
  // fresh decidedAt scenario: reset it to null to prove it is not set
  await prisma.analyticsState.update({ data: { decidedAt: null } });
  await svc.onModuleInit();
  assert.strictEqual(prisma.state.enabled, false);
  assert.strictEqual(prisma.state.instanceId, null);
  assert.strictEqual(prisma.state.decidedAt, null);
});

test("YAML true/false drives setConsent", async () => {
  const a = makeService(baseRows, { analytics: { enabled: true } });
  await a.svc.onModuleInit();
  assert.strictEqual(a.prisma.state.enabled, true);
  const b = makeService(baseRows, { analytics: { enabled: false } });
  await b.svc.onModuleInit();
  assert.strictEqual(b.prisma.state.enabled, false);
  assert.notStrictEqual(b.prisma.state.decidedAt, null);
});

test("active shares / reverse shares counted per where predicate", async () => {
  const past = new Date(Date.now() - 100000);
  const future = new Date(Date.now() + 100000);
  const { svc } = makeService(baseRows, undefined, {
    // correct 2 ("2-5"); dropping epoch -> 1 ("1"); dropping expiry -> 6 ("6-10")
    shares: [
      { expiration: new Date(0) },
      { expiration: future },
      { expiration: past },
      { expiration: past },
      { expiration: past },
      { expiration: past },
    ],
    // correct 1 ("1"); dropping expiry or uses check -> 2 ("2-5")
    reverseShares: [
      { shareExpiration: future, remainingUses: 1 },
      { shareExpiration: past, remainingUses: 1 },
      { shareExpiration: future, remainingUses: 0 },
    ],
  });
  const p = await svc.buildPayload("u");
  assert.strictEqual(p.active_shares, "2-5");
  assert.strictEqual(p.active_reverse_shares, "1");
});

test("every sendOffsetMinutes value reachable by a */15 tick", () => {
  for (let n = 0; n < 96; n++) {
    const offset = n * 15;
    const tick = new Date(Date.UTC(2030, 0, 1, 0, offset));
    assert.strictEqual(tick.getUTCMinutes() % 15, 0);
    const state = {
      enabled: true,
      consentVersion: CONSENT_VERSION,
      lastSentAt: null,
      sendOffsetMinutes: offset,
    };
    assert.strictEqual(
      shouldSendNow(state, tick, false),
      true,
      `offset ${offset}`,
    );
    if (offset > 0) {
      const before = new Date(tick.getTime() - 15 * 60 * 1000);
      assert.strictEqual(shouldSendNow(state, before, false), false);
    }
  }
});

test("send gates: recent send, consent version, env", () => {
  const now = new Date("2030-01-02T12:00:00Z");
  const s = {
    enabled: true,
    consentVersion: CONSENT_VERSION,
    lastSentAt: new Date(now.getTime() - 22 * 3600 * 1000),
    sendOffsetMinutes: 0,
  };
  assert.strictEqual(shouldSendNow(s, now, false), false);
  assert.strictEqual(
    shouldSendNow(
      { ...s, lastSentAt: new Date(now.getTime() - 24 * 3600 * 1000) },
      now,
      false,
    ),
    true,
  );
  assert.strictEqual(
    shouldSendNow({ ...s, lastSentAt: null, consentVersion: 0 }, now, false),
    false,
  );
  assert.strictEqual(
    shouldSendNow({ ...s, lastSentAt: null }, now, true),
    false,
  );
});

test("fetch throws -> attempt recorded, no retry on next tick", async () => {
  const { svc, prisma } = makeService();
  await svc.setConsent(true, "ui");
  let called = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = (async () => {
    called++;
    throw new Error("network down");
  }) as any;
  try {
    await prisma.analyticsState.update({ data: { sendOffsetMinutes: 0 } });
    await svc.maybeSend(new Date("2030-01-01T23:00:00Z"));
    assert.strictEqual(called, 1);
    assert.notStrictEqual(prisma.state.lastSentAt, null);
    assert.notStrictEqual(prisma.state.lastPayload, null);
    await svc.maybeSend(new Date("2030-01-01T23:15:00Z"));
    assert.strictEqual(called, 1);
  } finally {
    globalThis.fetch = orig;
  }
});

test("opt-out during in-flight buildPayload -> no fetch, no lastPayload", async () => {
  const { svc, prisma } = makeService();
  await svc.setConsent(true, "ui");
  await prisma.analyticsState.update({ data: { sendOffsetMinutes: 0 } });
  const origBuild = svc.buildPayload.bind(svc);
  svc.buildPayload = async (id: string) => {
    const p = await origBuild(id);
    await svc.setConsent(false, "ui");
    return p;
  };
  let called = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = (async () => {
    called++;
    return { ok: true } as any;
  }) as any;
  try {
    await svc.maybeSend(new Date("2030-01-01T23:59:00Z"));
    assert.strictEqual(called, 0);
    assert.strictEqual(prisma.state.lastPayload, null);
    assert.strictEqual(prisma.state.lastSentAt, null);
  } finally {
    globalThis.fetch = orig;
  }
});

test("opt-out during in-flight fetch -> final write does not resurrect data", async () => {
  const { svc, prisma } = makeService();
  await svc.setConsent(true, "ui");
  await prisma.analyticsState.update({ data: { sendOffsetMinutes: 0 } });
  const orig = globalThis.fetch;
  globalThis.fetch = (async () => {
    await svc.setConsent(false, "ui");
    return { ok: true } as any;
  }) as any;
  try {
    await svc.maybeSend(new Date("2030-01-01T23:59:00Z"));
    assert.strictEqual(prisma.state.lastPayload, null);
    assert.strictEqual(prisma.state.lastSentAt, null);
  } finally {
    globalThis.fetch = orig;
  }
});

test("config mirror false while state enabled -> no fetch", async () => {
  const { svc, prisma, config } = makeService();
  await svc.setConsent(true, "ui");
  await prisma.analyticsState.update({ data: { sendOffsetMinutes: 0 } });
  config.values["analytics.enabled"] = false;
  let called = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = (async () => {
    called++;
    return { ok: true } as any;
  }) as any;
  try {
    await svc.maybeSend(new Date("2030-01-01T23:59:00Z"));
    assert.strictEqual(called, 0);
    assert.strictEqual(prisma.state.lastPayload, null);
  } finally {
    globalThis.fetch = orig;
  }
});
