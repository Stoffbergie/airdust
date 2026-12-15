import type { MessageMention } from "@teamdust/contracts";
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "teamdust:drafts:v1";
const LEGACY_OUTBOX_KEY = "teamdust.outbox.v1";
const INFLIGHT_PENDING_KEY = "teamdust:inflight:v1";
const TAB_ID_SESSION_KEY = "teamdust:tabId";

function resolveDraftTabId(): string {
  const generated = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  if (typeof window === "undefined") return generated;
  try {
    const existing = window.sessionStorage?.getItem(TAB_ID_SESSION_KEY);
    if (existing && existing.length > 0) return existing;
    window.sessionStorage?.setItem(TAB_ID_SESSION_KEY, generated);
    return generated;
  } catch {
    return generated;
  }
}

const CURRENT_TAB_ID = resolveDraftTabId();

export interface InFlightPendingDraft {
  readonly id: string;
  readonly tenantId: string;
  readonly conversationId: string;
  readonly rootMessageId: string | null;
  readonly html: string;
  readonly plainText: string;
  readonly subject: string | null;
  readonly mentions: ReadonlyArray<MessageMention>;
}

interface StoredInFlightPending extends InFlightPendingDraft {
  readonly tabId: string;
  readonly savedAtMs: number;
}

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

function readInFlightList(): Array<StoredInFlightPending> {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(INFLIGHT_PENDING_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is StoredInFlightPending =>
        Boolean(entry) &&
        typeof entry === "object" &&
        typeof (entry as Record<string, unknown>).id === "string" &&
        typeof (entry as Record<string, unknown>).tenantId === "string" &&
        typeof (entry as Record<string, unknown>).conversationId === "string" &&
        typeof (entry as Record<string, unknown>).html === "string" &&
        typeof (entry as Record<string, unknown>).plainText === "string",
    );
  } catch {
    return [];
  }
}

function writeInFlightList(list: ReadonlyArray<StoredInFlightPending>): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (list.length === 0) window.localStorage.removeItem(INFLIGHT_PENDING_KEY);
    else window.localStorage.setItem(INFLIGHT_PENDING_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** Saves an in-flight optimistic message to localStorage so it survives an offline reload until confirmed or dismissed. */
export function saveInFlightPendingDraft(entry: InFlightPendingDraft): void {
  const existing = readInFlightList().filter((item) => item.id !== entry.id);
  writeInFlightList([
    ...existing,
    {
      ...entry,
      mentions: [...entry.mentions],
      tabId: CURRENT_TAB_ID,
      savedAtMs: Date.now(),
    },
  ]);
}

/** Removes an in-flight optimistic message backup once delivery is confirmed or the user dismisses it. */
export function removeInFlightPendingDraft(id: string): void {
  const existing = readInFlightList();
  const next = existing.filter((item) => item.id !== id);
  if (next.length !== existing.length) {
    writeInFlightList(next);
  }
}

function mergeRecordIntoDraftStore(
  store: DraftStore,
  record: {
    readonly tenantId: string;
    readonly conversationId: string;
    readonly rootMessageId: string | null;
    readonly html: string;
    readonly text: string;
    readonly subject: string;
    readonly mentions: ReadonlyArray<MessageMention>;
  },
): boolean {
  if (record.text.trim().length === 0 && record.subject.trim().length === 0) return false;
  const key = buildDraftKey(record.tenantId, record.conversationId, record.rootMessageId);
  const existing = store[key];
  if (existing !== undefined) {
    const mergedMentions = [
      ...record.mentions,
      ...existing.mentions.filter((m) => !record.mentions.some((inc) => inc.mri === m.mri)),
    ];
    store[key] = {
      html: `${record.html}${existing.html}`,
      text: existing.text.trim().length > 0 ? `${record.text}\n${existing.text}` : record.text,
      subject: existing.subject.trim().length > 0 ? existing.subject : record.subject,
      mentions: mergedMentions,
      updatedAt: Date.now(),
    };
  } else {
    store[key] = {
      html: record.html,
      text: record.text,
      subject: record.subject,
      mentions: [...record.mentions],
      updatedAt: Date.now(),
    };
  }
  return true;
}

/** Moves any legacy outbox items and reload-interrupted in-flight sends into regular composer drafts. */
export function migrateLegacyOutboxToDrafts(): number {
  if (typeof window === "undefined") return 0;
  const store = readStore();
  const touchedTenants = new Set<string>();
  let migratedLegacy = 0;
  let hasLegacyKey = false;

  try {
    const raw = window.localStorage.getItem(LEGACY_OUTBOX_KEY);
    if (raw !== null) {
      hasLegacyKey = true;
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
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
          const rec = entry as Record<string, unknown>;
          const tenantId = rec.tenantId as string;
          const merged = mergeRecordIntoDraftStore(store, {
            tenantId,
            conversationId: rec.conversationId as string,
            rootMessageId: typeof rec.rootMessageId === "string" ? rec.rootMessageId : null,
            html: rec.html as string,
            text: rec.plainText as string,
            subject: typeof rec.subject === "string" ? rec.subject : "",
            mentions: Array.isArray(rec.mentions)
              ? (rec.mentions as ReadonlyArray<MessageMention>)
              : [],
          });
          if (merged) {
            touchedTenants.add(tenantId);
            migratedLegacy += 1;
          }
        }
      }
    }
  } catch {
    if (hasLegacyKey) {
      try {
        window.localStorage.removeItem(LEGACY_OUTBOX_KEY);
      } catch {
        hasLegacyKey = false;
      }
      hasLegacyKey = false;
    }
  }

  const now = Date.now();
  const inFlight = readInFlightList();
  const remainingInFlight: Array<StoredInFlightPending> = [];
  let migratedInFlight = 0;
  for (const item of inFlight) {
    const ownedByReloadedTab = item.tabId === CURRENT_TAB_ID;
    const staleFromClosedTab = typeof item.savedAtMs === "number" && now - item.savedAtMs > 30_000;
    if (ownedByReloadedTab || staleFromClosedTab) {
      const merged = mergeRecordIntoDraftStore(store, {
        tenantId: item.tenantId,
        conversationId: item.conversationId,
        rootMessageId: item.rootMessageId,
        html: item.html,
        text: item.plainText,
        subject: item.subject ?? "",
        mentions: Array.isArray(item.mentions) ? item.mentions : [],
      });
      if (merged) {
        touchedTenants.add(item.tenantId);
        migratedInFlight += 1;
      }
    } else {
      remainingInFlight.push(item);
    }
  }

  const totalMigrated = migratedLegacy + migratedInFlight;
  if (totalMigrated > 0 && !writeStore(store)) {
    return 0;
  }
  if (hasLegacyKey) {
    try {
      window.localStorage.removeItem(LEGACY_OUTBOX_KEY);
    } catch {
      return totalMigrated;
    }
  }
  if (migratedInFlight > 0) {
    writeInFlightList(remainingInFlight);
  }
  for (const tenantId of touchedTenants) {
    notifyIfChanged(tenantId);
  }
  return totalMigrated;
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
