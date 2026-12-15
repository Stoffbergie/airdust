import type { MessageMention } from "@teamdust/contracts";
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "teamdust:drafts:v1";
const LEGACY_OUTBOX_KEY = "teamdust.outbox.v1";

export interface ComposerDraft {
  readonly html: string;
  readonly text: string;
  readonly subject: string;
  readonly mentions: ReadonlyArray<MessageMention>;
  readonly updatedAt: number;
}

type DraftStore = Record<string, ComposerDraft>;

const EMPTY_SET: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const cachedIdsByTenant = new Map<string, ReadonlySet<string>>();

function readStore(): DraftStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return parsed as DraftStore;
  } catch {
    return {};
  }
}

function writeStore(store: DraftStore): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

function notifyIfChanged(tenantId: string): void {
  const prev = cachedIdsByTenant.get(tenantId);
  const next = computeDraftConversationIds(tenantId);
  if (prev !== undefined && prev.size === next.size && [...prev].every((id) => next.has(id))) {
    return;
  }
  cachedIdsByTenant.set(tenantId, next);
  for (const listener of listeners) listener();
}

function computeDraftConversationIds(tenantId: string): ReadonlySet<string> {
  const prefix = `${tenantId}::`;
  const store = readStore();
  const ids = new Set<string>();
  for (const [key, draft] of Object.entries(store)) {
    if (!key.startsWith(prefix)) continue;
    if (draft.text.trim().length === 0 && draft.subject.trim().length === 0) continue;
    const rest = key.slice(prefix.length);
    const convId = rest.split("::")[0];
    if (convId) ids.add(convId);
  }
  return ids;
}

function tenantFromKey(key: string): string {
  const sep = key.indexOf("::");
  return sep > 0 ? key.slice(0, sep) : "";
}

function subscribeDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Builds a stable draft key scoped to tenant, conversation, and optional thread root. */
export function buildDraftKey(
  tenantId: string,
  conversationId: string,
  rootMessageId?: string | null,
): string {
  return rootMessageId
    ? `${tenantId}::${conversationId}::${rootMessageId}`
    : `${tenantId}::${conversationId}`;
}

/** Loads a persisted composer draft for the given key, if any. */
export function loadComposerDraft(key: string): ComposerDraft | null {
  const store = readStore();
  return store[key] ?? null;
}

/** Saves or clears a composer draft in localStorage and notifies subscribers only when a chat gains or loses a draft. */
export function saveComposerDraft(key: string, draft: ComposerDraft): boolean {
  const hasContent = draft.text.trim().length > 0 || draft.subject.trim().length > 0;
  const store = readStore();
  const existed = key in store;
  if (!hasContent) {
    if (existed) {
      delete store[key];
      writeStore(store);
      notifyIfChanged(tenantFromKey(key));
    }
    return false;
  }
  store[key] = draft;
  writeStore(store);
  if (!existed) {
    notifyIfChanged(tenantFromKey(key));
  }
  return true;
}

/** Clears a persisted composer draft for the given key. */
export function clearComposerDraft(key: string): void {
  const store = readStore();
  if (key in store) {
    delete store[key];
    writeStore(store);
    notifyIfChanged(tenantFromKey(key));
  }
}

/** Moves any legacy queued outbox items into regular composer drafts before removing the old key. */
export function migrateLegacyOutboxToDrafts(): number {
  if (typeof window === "undefined") return 0;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(LEGACY_OUTBOX_KEY);
  } catch {
    return 0;
  }
  if (!raw) return 0;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    try {
      window.localStorage.removeItem(LEGACY_OUTBOX_KEY);
    } catch {
      return 0;
    }
    return 0;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    try {
      window.localStorage.removeItem(LEGACY_OUTBOX_KEY);
    } catch {
      return 0;
    }
    return 0;
  }

  const store = readStore();
  const touchedTenants = new Set<string>();
  let migrated = 0;

  for (const entry of parsed) {
    if (
      !entry ||
      typeof entry !== "object" ||
      typeof (entry as Record<string, unknown>).tenantId !== "string" ||
      typeof (entry as Record<string, unknown>).conversationId !== "string" ||
      typeof (entry as Record<string, unknown>).html !== "string" ||
      typeof (entry as Record<string, unknown>).plainText !== "string"
    ) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const tenantId = record.tenantId as string;
    const conversationId = record.conversationId as string;
    const rootMessageId = typeof record.rootMessageId === "string" ? record.rootMessageId : null;
    const html = record.html as string;
    const text = record.plainText as string;
    const subject = typeof record.subject === "string" ? record.subject : "";
    const rawMentions = Array.isArray(record.mentions)
      ? (record.mentions as ReadonlyArray<MessageMention>)
      : [];
    if (text.trim().length === 0 && subject.trim().length === 0) continue;

    const key = buildDraftKey(tenantId, conversationId, rootMessageId);
    const existing = store[key];
    if (existing !== undefined) {
      const mergedMentions = [
        ...rawMentions,
        ...existing.mentions.filter((m) => !rawMentions.some((inc) => inc.mri === m.mri)),
      ];
      store[key] = {
        html: `${html}${existing.html}`,
        text: existing.text.trim().length > 0 ? `${text}\n${existing.text}` : text,
        subject: existing.subject.trim().length > 0 ? existing.subject : subject,
        mentions: mergedMentions,
        updatedAt: Date.now(),
      };
    } else {
      store[key] = {
        html,
        text,
        subject,
        mentions: [...rawMentions],
        updatedAt: Date.now(),
      };
    }
    touchedTenants.add(tenantId);
    migrated += 1;
  }

  if (migrated > 0 && !writeStore(store)) {
    return 0;
  }
  try {
    window.localStorage.removeItem(LEGACY_OUTBOX_KEY);
  } catch {
    return migrated;
  }
  for (const tenantId of touchedTenants) {
    notifyIfChanged(tenantId);
  }
  return migrated;
}

/** Reactively returns the cached set of conversation IDs with unsent drafts for the active tenant. */
export function useDraftConversationIds(tenantId: string | null): ReadonlySet<string> {
  return useSyncExternalStore(
    subscribeDrafts,
    () => {
      if (!tenantId) return EMPTY_SET;
      let cached = cachedIdsByTenant.get(tenantId);
      if (cached === undefined) {
        cached = computeDraftConversationIds(tenantId);
        cachedIdsByTenant.set(tenantId, cached);
      }
      return cached;
    },
    () => EMPTY_SET,
  );
}
