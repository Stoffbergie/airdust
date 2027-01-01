const STORAGE_PREFIX = "airdust.draft.";
const listeners = new Set<() => void>();
const memory = new Map<string, string>();
const refused = new Set<string>();

globalThis.addEventListener?.("storage", ({ key }) => {
  if (key?.startsWith(STORAGE_PREFIX) !== true) return;
  const draftKey = key.slice(STORAGE_PREFIX.length);
  if (refused.has(draftKey)) return;
  memory.delete(draftKey);
  notify();
});

/** Reads what is stored for a draft, or an empty text. */
export function readRaw(key: string): string {
  const held = memory.get(key);
  if (held !== undefined) return held;
  try {
    return window.localStorage.getItem(STORAGE_PREFIX + key) ?? "";
  } catch {
    return "";
  }
}

/** Stores a draft, also when the browser refuses to, for as long as the window is open. */
export function writeRaw(key: string, raw: string): boolean {
  memory.set(key, raw);
  let persisted = true;
  try {
    if (raw.length === 0) window.localStorage.removeItem(STORAGE_PREFIX + key);
    else window.localStorage.setItem(STORAGE_PREFIX + key, raw);
    refused.delete(key);
  } catch {
    refused.add(key);
    persisted = false;
  }
  notify();
  return persisted;
}

/** Whether writing this draft to localStorage was refused (e.g. quota exceeded). */
export function isStorageRefused(key: string): boolean {
  return refused.has(key);
}

/** Whether a draft is only in this window and would be lost with it. */
export function isAnyStorageRefused(): boolean {
  return refused.size > 0;
}

/** Whether a draft currently has a persisted copy in localStorage. */
export function hasStoredRaw(key: string): boolean {
  try {
    return window.localStorage.getItem(STORAGE_PREFIX + key) !== null;
  } catch {
    return false;
  }
}

/** Tells everything on screen that drafts changed. */
export function notify(): void {
  for (const listener of listeners) listener();
}

export function parseSaved<T>(raw: string, fallback: T): T {
  if (raw.length === 0) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Lists the keys that start with this text, stored now or in an earlier session. */
export function listSavedKeys(prefix: string): ReadonlyArray<string> {
  let stored: Array<string> = [];
  try {
    stored = Object.keys(window.localStorage)
      .filter((key) => key.startsWith(STORAGE_PREFIX))
      .map((key) => key.slice(STORAGE_PREFIX.length));
  } catch {
    void 0;
  }
  return [...new Set([...stored, ...memory.keys()])].filter((key) => key.startsWith(prefix));
}

/** Lists the attachment ids held inside messages waiting to be handed to the daemon. */
export function listWaitingFileIds(): ReadonlyArray<string> {
  return listSavedKeys("waiting:").flatMap((key) =>
    parseSaved<ReadonlyArray<{ readonly attachments?: ReadonlyArray<{ readonly id: string }> }>>(
      readRaw(key),
      [],
    ).flatMap(({ attachments = [] }) => attachments.map((file) => file.id)),
  );
}
