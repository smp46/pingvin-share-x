// Remembers the email addresses used as share recipients in this browser,
// so they can be suggested the next time a share is created.
// Stored only in localStorage, nothing is sent to the server.

const STORAGE_KEY = "recentRecipients";
const MAX_RECIPIENTS = 50;

const get = (): string[] => {
  if (typeof window === "undefined") return [];
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(stored)
      ? stored.filter((r): r is string => typeof r === "string")
      : [];
  } catch {
    return [];
  }
};

// Puts the given recipients first, most recently used first, without duplicates.
const add = (recipients: string[]) => {
  if (typeof window === "undefined" || recipients.length === 0) return;
  const added = recipients.map((r) => r.trim()).filter(Boolean);
  const lowerAdded = added.map((r) => r.toLowerCase());
  const updated = [
    ...added,
    ...get().filter((r) => !lowerAdded.includes(r.toLowerCase())),
  ].slice(0, MAX_RECIPIENTS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Storage full or disabled, suggestions are optional.
  }
};

const recentRecipients = {
  get,
  add,
};

export default recentRecipients;
