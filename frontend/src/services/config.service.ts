import axios from "axios";
import Config, { AdminConfig, UpdateConfig } from "../types/config.type";
import api from "./api.service";
import { stringToTimespan } from "../utils/date.util";

const categories = [
  "general",
  "appearance",
  "security",
  "email",
  "share",
  "smtp",
  "oauth",
  "ldap",
  "s3",
  "legal",
  "analytics",
  "cache",
];

const list = async (): Promise<Config[]> => {
  return (await api.get("/configs")).data;
};

const getByCategory = async (categoryInput: string): Promise<AdminConfig[]> => {
  let category: string;
  if (categories.indexOf(categoryInput.trim()) === -1) {
    category = "general";
  } else {
    category = categoryInput.trim();
  }

  return (await api.get(`/configs/admin/${category}`)).data;
};

const updateMany = async (data: UpdateConfig[]): Promise<AdminConfig[]> => {
  return (await api.patch("/configs/admin", data)).data;
};

const get = (
  key: string,
  configVariables: Config[],
  returnDefault: boolean = false,
): any => {
  if (!configVariables) return null;

  const configVariable = configVariables.filter(
    (variable) => variable.key == key,
  )[0];

  if (!configVariable) throw new Error(`Config variable ${key} not found`);

  const value = returnDefault
    ? configVariable.defaultValue
    : (configVariable.value ?? configVariable.defaultValue);

  if (configVariable.type == "number" || configVariable.type == "filesize")
    return parseInt(value);
  if (configVariable.type == "boolean") return value == "true";
  if (configVariable.type == "string" || configVariable.type == "text")
    return value;
  if (configVariable.type == "timespan") return stringToTimespan(value);
};

const finishSetup = async (): Promise<AdminConfig[]> => {
  return (await api.post("/configs/admin/finishSetup")).data;
};

const sendTestEmail = async (email: string) => {
  await api.post("/configs/admin/testEmail", { email });
};

const testRedisConnection = async () => {
  return (await api.post("/configs/admin/testRedis")).data as {
    ok: boolean;
    enabled: boolean;
  };
};

const RELEASE_CACHE_KEY = "pingvin.latestRelease";
const RELEASE_CACHE_TTL_MS = 60 * 60 * 1000;

let inflight: Promise<boolean> | null = null;

const readCachedTag = (): string | null | undefined => {
  try {
    const raw = window.localStorage.getItem(RELEASE_CACHE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return undefined;
    const { tag, checkedAt } = parsed as { tag?: unknown; checkedAt?: unknown };
    if (typeof checkedAt !== "number") return undefined;
    const now = Date.now();
    if (checkedAt > now) return undefined;
    if (now - checkedAt >= RELEASE_CACHE_TTL_MS) return undefined;
    return typeof tag === "string" ? tag : null;
  } catch {
    return undefined;
  }
};

const writeCachedTag = (tag: string | null) => {
  try {
    window.localStorage.setItem(
      RELEASE_CACHE_KEY,
      JSON.stringify({ tag, checkedAt: Date.now() }),
    );
  } catch {
    // ignore storage failures
  }
};

const fetchLatestReleaseTag = async (): Promise<string | null> => {
  try {
    const response = (
      await axios.get(
        "https://api.github.com/repos/smp46/pingvin-share-x/releases/latest",
      )
    ).data;
    const tag = response?.tag_name;
    return typeof tag === "string" ? tag : null;
  } catch {
    return null;
  }
};

const isNewReleaseAvailable = async (): Promise<boolean> => {
  if (typeof window === "undefined") return false;

  const cached = readCachedTag();
  if (cached !== undefined) {
    return cached !== null && cached.replace("v", "") != process.env.VERSION;
  }

  if (inflight) return inflight;

  inflight = (async () => {
    const tag = await fetchLatestReleaseTag();
    writeCachedTag(tag);
    return tag !== null && tag.replace("v", "") != process.env.VERSION;
  })();

  try {
    return await inflight;
  } finally {
    inflight = null;
  }
};

const changeLogo = async (file: File) => {
  const form = new FormData();
  form.append("file", file);

  await api.post("/configs/admin/logo", form);
};

const changeDarkLogo = async (file: File) => {
  const form = new FormData();
  form.append("file", file);

  await api.post("/configs/admin/logoDark", form);
};
export default {
  list,
  getByCategory,
  updateMany,
  get,
  finishSetup,
  sendTestEmail,
  testRedisConnection,
  isNewReleaseAvailable,
  changeLogo,
  changeDarkLogo,
};
