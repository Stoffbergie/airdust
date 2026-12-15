import type { MessageMention, MessageQuote } from "@teamdust/contracts";
import { useSyncExternalStore } from "react";

export type OutboxStatus = "pending" | "sending" | "failed";

export interface OutboxItem {
  readonly id: string;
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
  readonly error: string | null;
}

const STORAGE_KEY = "teamdust.outbox.v1";
export const UNDO_SEND_WINDOW_MS = 5_000;

const listeners = new Set<() => void>();
let cachedItems: ReadonlyArray<OutboxItem> | null = null;

function notify(): void {
  for (const listener of listeners) listener();
}

function readStorage(): ReadonlyArray<OutboxItem> {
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
        const wasSending = entry.status === "sending";
        const wasPending = entry.status === "pending";
        const expiredPending = wasPending && entry.sendAfterMs <= Date.now();
        let status: OutboxStatus = "failed";
        if (wasPending && !expiredPending) status = "pending";
        let error: string | null = typeof entry.error === "string" ? entry.error : null;
        if (wasSending) {
          error = "Send was interrupted by reload. Check the chat before retrying.";
        } else if (expiredPending) {
          error = "Not sent before reload.";
        }
        items.push({
          id: entry.id,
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
          autoRetry: wasSending || expiredPending ? false : entry.autoRetry === true,
          error,
        });
      }
    }
    return items;
  } catch {
    return [];
  }
}

function writeStorage(items: ReadonlyArray<OutboxItem>): void {
  cachedItems = items;
  if (typeof window !== "undefined") {
    try {
      if (items.length === 0) window.localStorage.removeItem(STORAGE_KEY);
      else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      return;
    }
  }
  notify();
}

/** Returns all persisted local outbox items across tenants. */
export function getAllOutboxItems(): ReadonlyArray<OutboxItem> {
  if (cachedItems === null) {
    cachedItems = readStorage();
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
  const now = Date.now();
  const item: OutboxItem = {
    id: `outbox-${now}-${Math.random().toString(36).slice(2, 8)}`,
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
    error: null,
  };
  writeStorage([...getAllOutboxItems(), item]);
  return item;
}

/** Updates an existing outbox item's status or error message. */
export function updateOutboxItem(
  id: string,
  patch: {
    readonly status?: OutboxStatus;
    readonly autoRetry?: boolean;
    readonly error?: string | null;
    readonly sendAfterMs?: number;
  },
): void {
  const current = getAllOutboxItems();
  let changed = false;
  const next = current.map((item) => {
    if (item.id !== id) return item;
    changed = true;
    return {
      ...item,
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
  const current = getAllOutboxItems();
  const removed = current.find((item) => item.id === id) ?? null;
  if (removed === null) return null;
  writeStorage(current.filter((item) => item.id !== id));
  return removed;
}

function subscribe(callback: () => void): () => void {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}

/** React hook returning the live snapshot of all persisted outbox items. */
export function useAllOutboxItems(): ReadonlyArray<OutboxItem> {
  return useSyncExternalStore(subscribe, getAllOutboxItems, () => []);
}
