import type { MessageMention, MessageQuote } from "@teamdust/contracts";
import { useSyncExternalStore } from "react";

export type OutboxStatus = "pending" | "sending" | "failed";

export interface OutboxItem {
  readonly id: string;
  readonly ownerTabId: string | null;
  readonly sendingStartedAtMs: number | null;
  readonly tenantId: string;
  readonly conversationId: string;
  readonly rootMessageId: string | null;
  readonly html: string;
  readonly plainText: string;
  readonly mentions: ReadonlyArray<MessageMention>;
  readonly subject: string | null;
  readonly replyTo: MessageQuote | null;
  readonly createdAt: string;
  readonly sendAfterMs: number;
  readonly status: OutboxStatus;
  readonly autoRetry: boolean;
  readonly persisted: boolean;
  readonly error: string | null;
}

interface RecoveredSnapshot {
  readonly ownerTabId: string | null;
  readonly sendingStartedAtMs: number | null;
  readonly rawStatus: OutboxStatus;
  readonly error: string;
}

const STORAGE_KEY = "teamdust.outbox.v1";
const TAB_ID_SESSION_KEY = "teamdust.outbox.tabId";
export const UNDO_SEND_WINDOW_MS = 5_000;

function resolveOutboxTabId(): string {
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

export const OUTBOX_TAB_ID = resolveOutboxTabId();

const listeners = new Set<() => void>();
let cachedItems: ReadonlyArray<OutboxItem> | null = null;
const memoryOnlyCreated = new Map<string, OutboxItem>();
const memoryOnlyUpdates = new Map<string, OutboxItem>();
const memoryOnlyRemovedIds = new Set<string>();
const recoveredSnapshots = new Map<string, RecoveredSnapshot>();
let storageListenerAttached = false;

function notify(): void {
  for (const listener of listeners) listener();
}

function readPersistedStorage(normalizeInitial: boolean): ReadonlyArray<OutboxItem> | null {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      recoveredSnapshots.clear();
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seenIds = new Set<string>();
    const items: Array<OutboxItem> = [];
    for (const entry of parsed) {
      if (
        entry &&
        typeof entry === "object" &&
        typeof entry.id === "string" &&
        typeof entry.tenantId === "string" &&
        typeof entry.conversationId === "string" &&
        typeof entry.html === "string" &&
        typeof entry.plainText === "string"
      ) {
        seenIds.add(entry.id);
        const ownerTabId = typeof entry.ownerTabId === "string" ? entry.ownerTabId : null;
        const sendingStartedAtMs =
          typeof entry.sendingStartedAtMs === "number" ? entry.sendingStartedAtMs : null;
        const rawStatus: OutboxStatus =
          entry.status === "pending" || entry.status === "sending" ? entry.status : "failed";
        const expiredPending = rawStatus === "pending" && entry.sendAfterMs <= Date.now();
        let status: OutboxStatus = rawStatus;
        let error: string | null = typeof entry.error === "string" ? entry.error : null;
        let autoRetry = entry.autoRetry === true;

        if (normalizeInitial) {
          if (rawStatus === "sending") {
            status = "failed";
            error = "Send was interrupted by reload. Check the chat before retrying.";
            autoRetry = false;
            recoveredSnapshots.set(entry.id, {
              ownerTabId,
              sendingStartedAtMs,
              rawStatus,
              error,
            });
          } else if (expiredPending) {
            status = "failed";
            error = "Not sent before reload.";
            autoRetry = false;
            recoveredSnapshots.set(entry.id, {
              ownerTabId,
              sendingStartedAtMs,
              rawStatus,
              error,
            });
          }
        } else {
          const recovered = recoveredSnapshots.get(entry.id);
          if (recovered !== undefined) {
            if (
              recovered.rawStatus === rawStatus &&
              recovered.ownerTabId === ownerTabId &&
              recovered.sendingStartedAtMs === sendingStartedAtMs
            ) {
              status = "failed";
              error = recovered.error;
              autoRetry = false;
            } else {
              recoveredSnapshots.delete(entry.id);
            }
          }
        }

        items.push({
          id: entry.id,
          ownerTabId,
          sendingStartedAtMs,
          tenantId: entry.tenantId,
          conversationId: entry.conversationId,
          rootMessageId: typeof entry.rootMessageId === "string" ? entry.rootMessageId : null,
          html: entry.html,
          plainText: entry.plainText,
          mentions: Array.isArray(entry.mentions) ? entry.mentions : [],
          subject: typeof entry.subject === "string" ? entry.subject : null,
          replyTo: entry.replyTo && typeof entry.replyTo === "object" ? entry.replyTo : null,
          createdAt:
            typeof entry.createdAt === "string" ? entry.createdAt : new Date().toISOString(),
          sendAfterMs: typeof entry.sendAfterMs === "number" ? entry.sendAfterMs : Date.now(),
          status,
          autoRetry,
          persisted: true,
          error,
        });
      }
    }
    for (const id of recoveredSnapshots.keys()) {
      if (!seenIds.has(id)) recoveredSnapshots.delete(id);
    }
    return items;
  } catch {
    return null;
  }
}

function mergeWithMemoryState(
  persistedItems: ReadonlyArray<OutboxItem> | null,
): ReadonlyArray<OutboxItem> {
  if (persistedItems === null) {
    return cachedItems ?? Array.from(memoryOnlyCreated.values());
  }
  const merged: Array<OutboxItem> = [];
  const persistedIds = new Set<string>();
  for (const item of persistedItems) {
    persistedIds.add(item.id);
    if (memoryOnlyRemovedIds.has(item.id)) continue;
    const override = memoryOnlyUpdates.get(item.id);
    if (override !== undefined) {
      merged.push(override);
    } else {
      merged.push(item);
    }
  }
  for (const id of memoryOnlyUpdates.keys()) {
    if (!persistedIds.has(id)) {
      memoryOnlyUpdates.delete(id);
    }
  }
  for (const id of memoryOnlyRemovedIds) {
    if (!persistedIds.has(id)) {
      memoryOnlyRemovedIds.delete(id);
    }
  }
  for (const [id, item] of memoryOnlyCreated) {
    if (!persistedIds.has(id) && !memoryOnlyRemovedIds.has(id)) {
      merged.push(item);
    }
  }
  return merged;
}

function readMergedItems(normalizeInitial: boolean): ReadonlyArray<OutboxItem> {
  return mergeWithMemoryState(readPersistedStorage(normalizeInitial));
}

type OutboxWriteChange =
  | { readonly kind: "create"; readonly item: OutboxItem }
  | { readonly kind: "update"; readonly item: OutboxItem }
  | { readonly kind: "remove"; readonly id: string };

function writeStorage(items: ReadonlyArray<OutboxItem>, change: OutboxWriteChange): void {
  let persisted = true;
  if (typeof window !== "undefined") {
    try {
      if (items.length === 0) window.localStorage.removeItem(STORAGE_KEY);
      else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      persisted = false;
    }
  }
  if (persisted) {
    memoryOnlyCreated.clear();
    memoryOnlyUpdates.clear();
    memoryOnlyRemovedIds.clear();
    cachedItems = items.map((item) => (item.persisted ? item : { ...item, persisted: true }));
  } else {
    if (change.kind === "create") {
      memoryOnlyRemovedIds.delete(change.item.id);
      memoryOnlyCreated.set(change.item.id, { ...change.item, persisted: false });
    } else if (change.kind === "update") {
      const unpersisted: OutboxItem = { ...change.item, persisted: false };
      if (memoryOnlyCreated.has(change.item.id)) {
        memoryOnlyCreated.set(change.item.id, unpersisted);
      } else {
        memoryOnlyUpdates.set(change.item.id, unpersisted);
      }
    } else {
      memoryOnlyCreated.delete(change.id);
      memoryOnlyUpdates.delete(change.id);
      memoryOnlyRemovedIds.add(change.id);
    }
    cachedItems = items.map((item) => {
      if (memoryOnlyCreated.has(item.id) || memoryOnlyUpdates.has(item.id)) {
        return { ...item, persisted: false };
      }
      return item;
    });
  }
  notify();
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") return;
  storageListenerAttached = true;
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== STORAGE_KEY) return;
    cachedItems = readMergedItems(false);
    notify();
  });
}

/** Re-reads outbox items from localStorage while preserving memory-only entries and reload recovery state. */
export function refreshOutboxFromStorage(): ReadonlyArray<OutboxItem> {
  ensureStorageListener();
  cachedItems = readMergedItems(false);
  notify();
  return cachedItems;
}

/** Returns all persisted and memory-only local outbox items across tenants. */
export function getAllOutboxItems(): ReadonlyArray<OutboxItem> {
  ensureStorageListener();
  if (cachedItems === null) {
    cachedItems = readMergedItems(true);
  }
  return cachedItems;
}

/** Enqueues a new outgoing message with a 5-second undo window. */
export function enqueueOutboxItem(input: {
  readonly tenantId: string;
  readonly conversationId: string;
  readonly rootMessageId?: string | null | undefined;
  readonly html: string;
  readonly plainText: string;
  readonly mentions: ReadonlyArray<MessageMention>;
  readonly subject?: string | null | undefined;
  readonly replyTo?: MessageQuote | null | undefined;
}): OutboxItem {
  const existing = readMergedItems(false);
  const now = Date.now();
  const item: OutboxItem = {
    id: `outbox-${now}-${Math.random().toString(36).slice(2, 8)}`,
    ownerTabId: OUTBOX_TAB_ID,
    sendingStartedAtMs: null,
    tenantId: input.tenantId,
    conversationId: input.conversationId,
    rootMessageId: input.rootMessageId ?? null,
    html: input.html,
    plainText: input.plainText,
    mentions: [...input.mentions],
    subject: input.subject ?? null,
    replyTo: input.replyTo ?? null,
    createdAt: new Date(now).toISOString(),
    sendAfterMs: now + UNDO_SEND_WINDOW_MS,
    status: "pending",
    autoRetry: false,
    persisted: true,
    error: null,
  };
  writeStorage([...existing, item], { kind: "create", item });
  return cachedItems?.find((entry) => entry.id === item.id) ?? item;
}

/** Updates an existing outbox item's status or error message. */
export function updateOutboxItem(
  id: string,
  patch: {
    readonly ownerTabId?: string | null;
    readonly sendingStartedAtMs?: number | null;
    readonly status?: OutboxStatus;
    readonly autoRetry?: boolean;
    readonly error?: string | null;
    readonly sendAfterMs?: number;
  },
): void {
  const current = readMergedItems(false);
  let updatedItem: OutboxItem | undefined;
  const next = current.map((item) => {
    if (item.id !== id) return item;
    const nextStatus = patch.status ?? item.status;
    let nextSendingStartedAtMs = item.sendingStartedAtMs;
    if (patch.sendingStartedAtMs !== undefined) {
      nextSendingStartedAtMs = patch.sendingStartedAtMs;
    } else if (patch.status === "sending") {
      nextSendingStartedAtMs = Date.now();
    } else if (patch.status !== undefined) {
      nextSendingStartedAtMs = null;
    }
    updatedItem = {
      ...item,
      ...(patch.ownerTabId !== undefined ? { ownerTabId: patch.ownerTabId } : {}),
      sendingStartedAtMs: nextSendingStartedAtMs,
      status: nextStatus,
      ...(patch.autoRetry !== undefined ? { autoRetry: patch.autoRetry } : {}),
      ...(patch.error !== undefined ? { error: patch.error } : {}),
      ...(patch.sendAfterMs !== undefined ? { sendAfterMs: patch.sendAfterMs } : {}),
    };
    return updatedItem;
  });
  if (updatedItem !== undefined) {
    recoveredSnapshots.delete(id);
    writeStorage(next, { kind: "update", item: updatedItem });
  }
}

/** Removes an outbox item (after send succeeds, undo, or discard). */
export function removeOutboxItem(id: string): OutboxItem | null {
  const current = readMergedItems(false);
  const removed = current.find((item) => item.id === id) ?? null;
  if (removed === null) return null;
  recoveredSnapshots.delete(id);
  writeStorage(
    current.filter((item) => item.id !== id),
    { kind: "remove", id },
  );
  return removed;
}

/** Resets in-memory outbox cache for isolated unit tests. */
export function resetOutboxMemoryCache(): void {
  cachedItems = null;
  memoryOnlyCreated.clear();
  memoryOnlyUpdates.clear();
  memoryOnlyRemovedIds.clear();
  recoveredSnapshots.clear();
  storageListenerAttached = false;
}

function subscribe(callback: () => void): () => void {
  ensureStorageListener();
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}

/** React hook returning the live snapshot of all persisted outbox items. */
export function useAllOutboxItems(): ReadonlyArray<OutboxItem> {
  return useSyncExternalStore(subscribe, getAllOutboxItems, () => []);
}
