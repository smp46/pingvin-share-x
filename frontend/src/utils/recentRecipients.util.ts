// Remembers the email addresses a signed-in user used as share recipients,
// so they can be suggested the next time that user creates a share.
// Stored only in localStorage, nothing is sent to the server. Each account
// has its own list, so a different account signing in on the same browser
// never sees them.

const STORAGE_KEY_PREFIX = "recentRecipients:";
// Unscoped key used by the first version; shared between accounts, so it is
// removed instead of migrated.
const LEGACY_STORAGE_KEY = "recentRecipients";
const MAX_RECIPIENTS = 50;

const storageKey = (userId: string) => `${STORAGE_KEY_PREFIX}${userId}`;

const removeLegacyList = () => {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // Storage disabled, nothing to remove.
  }
};

const get = (userId?: string): string[] => {
  if (typeof window === "undefined" || !userId) return [];
  removeLegacyList();
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey(userId)) ?? "[]");
    return Array.isArray(stored)
      ? stored.filter((r): r is string => typeof r === "string")
      : [];
  } catch {
    return [];
  }
};

// Puts the given recipients first, most recently used first. Addresses that
// differ only in letter case count as one; the most recent spelling is kept.
const add = (userId: string | undefined, recipients: string[]) => {
  if (typeof window === "undefined" || !userId || recipients.length === 0)
    return;
  const seen = new Set<string>();
  const updated = [
    // Newest entry first, so a batch larger than the limit keeps the latest.
    ...recipients.map((r) => r.trim()).reverse(),
    ...get(userId),
  ]
    .filter((r) => {
      const key = r.toLowerCase();
      if (!r || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_RECIPIENTS);
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(updated));
  } catch {
    // Storage full or disabled, suggestions are optional.
  }
};

const recentRecipients = {
  get,
  add,
};

export default recentRecipients;
