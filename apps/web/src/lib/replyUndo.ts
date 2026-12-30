// @effect-diagnostics globalDate:off globalTimers:off
import { endTold, tell } from "./headerNotices.ts";
import { undoTime } from "./notices.ts";
import { endQueuedNotice } from "./rowNotices.ts";

const UNDO_MS = 8_000;
const TIME_TO_APPEAR_MS = 400;

interface QueuedReply {
  readonly text: string;
  readonly sendsAt: number | undefined;
  readonly undo: () => void;
}

interface RegisteredReply extends QueuedReply {
  readonly undoUntil: number;
  readonly expires: ReturnType<typeof setTimeout>;
}

const queued = new Map<string, RegisteredReply>();
const onScreen = new Set<string>();
const messages = new Map<string, string>();
const pendingAppears = new Map<string, ReturnType<typeof setTimeout>>();

function clearPendingAppear(outboxId: string): void {
  const timer = pendingAppears.get(outboxId);
  if (timer === undefined) return;
  clearTimeout(timer);
  pendingAppears.delete(outboxId);
}

function dismissMessage(outboxId: string): void {
  const message = messages.get(outboxId);
  messages.delete(outboxId);
  if (message !== undefined) endTold(message);
}

/** Ends that for a reply that was taken back or is sent at once. */
export function endReplyUndo(outboxId: string): void {
  clearPendingAppear(outboxId);
  const entry = queued.get(outboxId);
  if (entry !== undefined) {
    clearTimeout(entry.expires);
    queued.delete(outboxId);
  }
  dismissMessage(outboxId);
  endQueuedNotice(outboxId);
}

/** Offers to undo a reply in a message, unless it stands in a conversation on screen by then. */
export function offerReplyUndo(outboxId: string): void {
  clearPendingAppear(outboxId);
  const timer = setTimeout(() => {
    pendingAppears.delete(outboxId);
    const reply = queued.get(outboxId);
    if (reply === undefined) return;
    if (reply.undoUntil <= Date.now()) {
      endReplyUndo(outboxId);
      return;
    }
    if (onScreen.has(outboxId) || messages.has(outboxId)) return;
    const action = { label: "Undo", onAction: reply.undo };
    let id = "";
    id = tell(reply.text, {
      ...undoTime(reply.sendsAt),
      action,
      onDismiss: () => {
        if (messages.get(outboxId) === id) messages.delete(outboxId);
        const current = queued.get(outboxId);
        if (current !== undefined && current.undoUntil <= Date.now()) endReplyUndo(outboxId);
      },
    });
    messages.set(outboxId, id);
  }, TIME_TO_APPEAR_MS);
  pendingAppears.set(outboxId, timer);
}

/**
 * Keeps the undo of a queued reply until it is sent. It stands on the reply itself, and the header
 * only offers it when the reply did not come on screen.
 */
export function keepReplyUndo(outboxId: string, reply: QueuedReply): void {
  endReplyUndo(outboxId);
  const undoUntil = reply.sendsAt ?? Date.now() + UNDO_MS;
  const expires = setTimeout(
    () => {
      if (queued.get(outboxId)?.expires === expires) endReplyUndo(outboxId);
    },
    Math.max(0, undoUntil - Date.now()),
  );
  queued.set(outboxId, { ...reply, undoUntil, expires });
  offerReplyUndo(outboxId);
}

/** Says that a reply is on screen with its own Undo. Call what it returns once it no longer is. */
export function markReplyOnScreen(outboxId: string): () => void {
  onScreen.add(outboxId);
  clearPendingAppear(outboxId);
  dismissMessage(outboxId);
  return () => {
    onScreen.delete(outboxId);
  };
}
