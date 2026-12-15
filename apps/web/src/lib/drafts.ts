import { useSyncExternalStore } from "react";

import type { MessageMention } from "@teamdust/contracts";

const STORAGE_KEY = "teamdust:drafts:v1";
const LEGACY_OUTBOX_KEY = "teamdust.outbox.v1";
const INFLIGHT_PENDING_KEY = "teamdust:inflight:v1";
const TAB_HEARTBEATS_KEY = "teamdust:tabHeartbeats:v1";
const TAB_ID_SESSION_KEY = "teamdust:tabId";
const TAB_HEARTBEAT_INTERVAL_MS = 10_000;
const TAB_HEARTBEAT_TTL_MS = 30_000;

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

/**
 * Saves or clears a composer draft in localStorage and notifies subscribers only when a chat gains
 * or loses a draft.
 */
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

let heartbeatTimer: number | null = null;
let unloadListenerAttached = false;

function readTabHeartbeats(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(TAB_HEARTBEATS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const result: Record<string, number> = {};
    for (const [tabId, ts] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof ts === "number" && Number.isFinite(ts)) {
        result[tabId] = ts;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeTabHeartbeats(map: Record<string, number>): void {
  if (typeof window === "undefined") return;
  try {
    if (Object.keys(map).length === 0) window.localStorage.removeItem(TAB_HEARTBEATS_KEY);
    else window.localStorage.setItem(TAB_HEARTBEATS_KEY, JSON.stringify(map));
  } catch {}
}

function touchCurrentTabHeartbeat(): void {
  if (typeof window === "undefined") return;
  const now = Date.now();
  const map = readTabHeartbeats();
  for (const [tabId, ts] of Object.entries(map)) {
    if (now - ts > TAB_HEARTBEAT_TTL_MS * 4) delete map[tabId];
  }
  map[CURRENT_TAB_ID] = now;
  writeTabHeartbeats(map);
}

function clearCurrentTabHeartbeat(): void {
  if (heartbeatTimer !== null && typeof window !== "undefined") {
    window.clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  const map = readTabHeartbeats();
  if (CURRENT_TAB_ID in map) {
    delete map[CURRENT_TAB_ID];
    writeTabHeartbeats(map);
  }
}

function ensureHeartbeatRunning(): void {
  if (typeof window === "undefined") return;
  touchCurrentTabHeartbeat();
  if (heartbeatTimer === null && typeof window.setInterval === "function") {
    heartbeatTimer = window.setInterval(() => {
      if (readInFlightList().some((item) => item.tabId === CURRENT_TAB_ID)) {
        touchCurrentTabHeartbeat();
      } else {
        clearCurrentTabHeartbeat();
      }
    }, TAB_HEARTBEAT_INTERVAL_MS);
  }
  if (!unloadListenerAttached && typeof window.addEventListener === "function") {
    unloadListenerAttached = true;
    window.addEventListener("pagehide", clearCurrentTabHeartbeat);
  }
}

/**
 * Saves an in-flight optimistic message to localStorage so it survives an offline reload until
 * confirmed or dismissed.
 */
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
  ensureHeartbeatRunning();
}

/**
 * Removes an in-flight optimistic message backup once delivery is confirmed or the user dismisses
 * it.
 */
export function removeInFlightPendingDraft(id: string): void {
  const existing = readInFlightList();
  const next = existing.filter((item) => item.id !== id);
  if (next.length !== existing.length) {
    writeInFlightList(next);
  }
  if (!next.some((item) => item.tabId === CURRENT_TAB_ID)) {
    clearCurrentTabHeartbeat();
  }
}

interface RecoverableDraftRecord {
  readonly tenantId: string;
  readonly conversationId: string;
  readonly rootMessageId: string | null;
  readonly html: string;
  readonly text: string;
  readonly subject: string;
  readonly mentions: ReadonlyArray<MessageMention>;
}

function mergeOrderedRecordsIntoDraftStore(
  store: DraftStore,
  records: ReadonlyArray<RecoverableDraftRecord>,
): ReadonlySet<string> {
  const grouped = new Map<string, Array<RecoverableDraftRecord>>();
  for (const record of records) {
    if (record.text.trim().length === 0 && record.subject.trim().length === 0) continue;
    const key = buildDraftKey(record.tenantId, record.conversationId, record.rootMessageId);
    const list = grouped.get(key);
    if (list !== undefined) list.push(record);
    else grouped.set(key, [record]);
  }

  const touchedTenants = new Set<string>();
  for (const [key, list] of grouped) {
    let combinedHtml = "";
    const textParts: Array<string> = [];
    let combinedSubject = "";
    const combinedMentions: Array<MessageMention> = [];
    for (const record of list) {
      combinedHtml += record.html;
      if (record.text.trim().length > 0) textParts.push(record.text);
      if (combinedSubject.length === 0 && record.subject.trim().length > 0) {
        combinedSubject = record.subject;
      }
      for (const mention of record.mentions) {
        if (!combinedMentions.some((m) => m.mri === mention.mri)) {
          combinedMentions.push(mention);
        }
      }
      touchedTenants.add(record.tenantId);
    }
    const combinedText = textParts.join("\n");
    const existing = store[key];
    if (existing !== undefined) {
      const mergedMentions = [
        ...combinedMentions,
        ...existing.mentions.filter((m) => !combinedMentions.some((inc) => inc.mri === m.mri)),
      ];
      store[key] = {
        html: `${combinedHtml}${existing.html}`,
        text: existing.text.trim().length > 0 ? `${combinedText}\n${existing.text}` : combinedText,
        subject: existing.subject.trim().length > 0 ? existing.subject : combinedSubject,
        mentions: mergedMentions,
        updatedAt: Date.now(),
      };
    } else {
      store[key] = {
        html: combinedHtml,
        text: combinedText,
        subject: combinedSubject,
        mentions: combinedMentions,
        updatedAt: Date.now(),
      };
    }
  }
  return touchedTenants;
}

/**
 * Moves any legacy outbox items and reload-interrupted in-flight sends into regular composer
 * drafts.
 */
export function migrateLegacyOutboxToDrafts(): number {
  if (typeof window === "undefined") return 0;
  const store = readStore();
  const recoverable: Array<RecoverableDraftRecord> = [];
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
          const text = rec.plainText as string;
          const subject = typeof rec.subject === "string" ? rec.subject : "";
          if (text.trim().length === 0 && subject.trim().length === 0) continue;
          recoverable.push({
            tenantId: rec.tenantId as string,
            conversationId: rec.conversationId as string,
            rootMessageId: typeof rec.rootMessageId === "string" ? rec.rootMessageId : null,
            html: rec.html as string,
            text,
            subject,
            mentions: Array.isArray(rec.mentions)
              ? (rec.mentions as ReadonlyArray<MessageMention>)
              : [],
          });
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
  const heartbeats = readTabHeartbeats();
  const inFlight = readInFlightList();
  const remainingInFlight: Array<StoredInFlightPending> = [];
  let migratedInFlight = 0;
  for (const item of inFlight) {
    const ownedByReloadedTab = item.tabId === CURRENT_TAB_ID;
    const ownerHeartbeat = heartbeats[item.tabId];
    const ownerTabActive =
      !ownedByReloadedTab &&
      ownerHeartbeat !== undefined &&
      now - ownerHeartbeat <= TAB_HEARTBEAT_TTL_MS;
    if (ownedByReloadedTab || !ownerTabActive) {
      const subject = item.subject ?? "";
      if (item.plainText.trim().length > 0 || subject.trim().length > 0) {
        recoverable.push({
          tenantId: item.tenantId,
          conversationId: item.conversationId,
          rootMessageId: item.rootMessageId,
          html: item.html,
          text: item.plainText,
          subject,
          mentions: Array.isArray(item.mentions) ? item.mentions : [],
        });
        migratedInFlight += 1;
      }
    } else {
      remainingInFlight.push(item);
    }
  }

  const totalMigrated = recoverable.length;
  const touchedTenants = mergeOrderedRecordsIntoDraftStore(store, recoverable);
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
