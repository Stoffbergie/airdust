import type { MessageMention, MessageQuote } from "@teamdust/contracts";
import { useSyncExternalStore } from "react";

export type OutboxStatus = "pending" | "sending" | "failed";

export interface OutboxItem {
  readonly id: string;
  readonly ownerTabId: string | null;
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

const STORAGE_KEY = "teamdust.outbox.v1";
export const UNDO_SEND_WINDOW_MS = 5_000;
export const OUTBOX_TAB_ID = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const listeners = new Set<() => void>();
let cachedItems: ReadonlyArray<OutboxItem> | null = null;
let storageListenerAttached = false;

function notify(): void {
  for (const listener of listeners) listener();
}

function readStorage(normalizeInitial: boolean): ReadonlyArray<OutboxItem> | null {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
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
        const ownerTabId = typeof entry.ownerTabId === "string" ? entry.ownerTabId : null;
        const rawStatus: OutboxStatus =
          entry.status === "pending" || entry.status === "sending" ? entry.status : "failed";
        const expiredPending = rawStatus === "pending" && entry.sendAfterMs <= Date.now();
        let status: OutboxStatus = rawStatus;
        let error: string | null = typeof entry.error === "string" ? entry.error : null;
        let autoRetry = entry.autoRetry === true;
        if (normalizeInitial) {
          if (rawStatus === "sending" && ownerTabId === null) {
            status = "failed";
            error = "Send was interrupted by reload. Check the chat before retrying.";
            autoRetry = false;
          } else if (expiredPending) {
            status = "failed";
            error = "Not sent before reload.";
            autoRetry = false;
          } else if (rawStatus === "sending") {
            status = "failed";
            error = "Send was interrupted by reload. Check the chat before retrying.";
            autoRetry = false;
          }
        }
        items.push({
          id: entry.id,
          ownerTabId,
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
    return items;
  } catch {
    return null;
  }
}

function writeStorage(items: ReadonlyArray<OutboxItem>): void {
  let persisted = true;
  if (typeof window !== "undefined") {
    try {
      if (items.length === 0) window.localStorage.removeItem(STORAGE_KEY);
      else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      persisted = false;
    }
  }
  cachedItems = persisted ? items : items.map((item) => ({ ...item, persisted: false }));
  notify();
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") return;
  storageListenerAttached = true;
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== STORAGE_KEY) return;
    const fresh = readStorage(false);
    if (fresh !== null) {
      cachedItems = fresh;
      notify();
    }
  });
}

/** Re-reads outbox items from localStorage so cross-tab changes are visible before dispatch. */
export function refreshOutboxFromStorage(): ReadonlyArray<OutboxItem> {
  ensureStorageListener();
  const fresh = readStorage(false);
  if (fresh !== null) {
    cachedItems = fresh;
    notify();
    return fresh;
  }
  return cachedItems ?? [];
}

/** Returns all persisted local outbox items across tenants. */
export function getAllOutboxItems(): ReadonlyArray<OutboxItem> {
  ensureStorageListener();
  if (cachedItems === null) {
    cachedItems = readStorage(true) ?? [];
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
  const existing = readStorage(false) ?? getAllOutboxItems();
  const now = Date.now();
  const item: OutboxItem = {
    id: `outbox-${now}-${Math.random().toString(36).slice(2, 8)}`,
    ownerTabId: OUTBOX_TAB_ID,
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
  writeStorage([...existing, item]);
  return cachedItems?.find((entry) => entry.id === item.id) ?? item;
}

/** Updates an existing outbox item's status or error message. */
export function updateOutboxItem(
  id: string,
  patch: {
    readonly ownerTabId?: string | null;
    readonly status?: OutboxStatus;
    readonly autoRetry?: boolean;
    readonly error?: string | null;
    readonly sendAfterMs?: number;
  },
): void {
  const current = readStorage(false) ?? getAllOutboxItems();
  let changed = false;
  const next = current.map((item) => {
    if (item.id !== id) return item;
    changed = true;
    return {
      ...item,
      ...(patch.ownerTabId !== undefined ? { ownerTabId: patch.ownerTabId } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.autoRetry !== undefined ? { autoRetry: patch.autoRetry } : {}),
      ...(patch.error !== undefined ? { error: patch.error } : {}),
      ...(patch.sendAfterMs !== undefined ? { sendAfterMs: patch.sendAfterMs } : {}),
    };
  });
  if (changed) writeStorage(next);
}

/** Removes an outbox item (after send succeeds, undo, or discard). */
export function removeOutboxItem(id: string): OutboxItem | null {
  const current = readStorage(false) ?? getAllOutboxItems();
  const removed = current.find((item) => item.id === id) ?? null;
  if (removed === null) return null;
  writeStorage(current.filter((item) => item.id !== id));
  return removed;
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
