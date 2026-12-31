import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { AnsweredMessage, WrittenText } from "@airdust/contracts";

import { isAttaching, noteMovedDraft } from "./draftActivity.ts";
import { parseSaved, readRaw, writeRaw } from "./draftStorage.ts";
import { endTold, tell } from "./headerNotices.ts";
import { type CancelledSend, describeCancel, WAITS_AS_DRAFT } from "./heldMailActions.ts";
import { showFailure } from "./notices.ts";
import {
  checkReminderDraft,
  isReminderCompleted,
  parseReminderDraftKey,
} from "./reminderDraftKey.ts";
import { endReplyUndo } from "./replyUndo.ts";
import { restoreChatText } from "./restoreDraft.ts";
import { EMPTY_REPLY, newDraftId, readReply, type SavedReply, saveReply } from "./savedDrafts.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";

const BOX_KEYS_STORAGE = "chat-outbox-keys";
const SHARED_OUTBOX_STORAGE = "chat-shared-outbox-ids";
const MAX_TRACKED_SHARED = 200;
const recentChatOutboxIds = new Set<string>();

function readSharedOutboxIds(): ReadonlyArray<string> {
  return parseSaved<ReadonlyArray<string>>(readRaw(SHARED_OUTBOX_STORAGE), []);
}

function writeSharedOutboxIds(ids: ReadonlyArray<string>): void {
  writeRaw(SHARED_OUTBOX_STORAGE, ids.length === 0 ? "" : JSON.stringify(ids));
}

function forgetSharedChatSend(outboxId: string): void {
  recentChatOutboxIds.delete(outboxId);
  const current = readSharedOutboxIds();
  if (!current.includes(outboxId)) return;
  writeSharedOutboxIds(current.filter((id) => id !== outboxId));
}

/** Remembers that an outbox message came from sharing a note rather than a chat composer. */
export function markSharedChatSend(outboxId: string): void {
  recentChatOutboxIds.add(outboxId);
  const next = [...readSharedOutboxIds().filter((id) => id !== outboxId), outboxId];
  writeSharedOutboxIds(next.slice(-MAX_TRACKED_SHARED));
}

/** Whether an outbox entry came from sharing a note rather than a chat composer. */
export function isSharedChatSend(outboxId: string): boolean {
  return readSharedOutboxIds().includes(outboxId);
}

/** Names the text box a message was written in. */
export function chatDraftKey(channelId: string, parentId?: string): string {
  return parentId === undefined ? `chat:${channelId}` : `chat:${channelId}:${parentId}`;
}

function readBoxKeys(): Readonly<Record<string, string>> {
  return parseSaved<Readonly<Record<string, string>>>(readRaw(BOX_KEYS_STORAGE), {});
}

function writeBoxKeys(entries: ReadonlyArray<readonly [string, string]>): void {
  writeRaw(
    BOX_KEYS_STORAGE,
    entries.length === 0 ? "" : JSON.stringify(Object.fromEntries(entries)),
  );
}

/** Remembers which non-chat box (such as a reminder reply) staged a queued chat message. */
export function rememberChatDraftKey(outboxId: string, draftKey: string): void {
  recentChatOutboxIds.add(outboxId);
  const entries = Object.entries(readBoxKeys()).filter(([id]) => id !== outboxId);
  writeBoxKeys([...entries, [outboxId, draftKey]]);
}

function forgetChatDraftKey(outboxId: string): void {
  recentChatOutboxIds.delete(outboxId);
  const current = readBoxKeys();
  if (!(outboxId in current)) return;
  writeBoxKeys(Object.entries(current).filter(([id]) => id !== outboxId));
}

/** Drops chat outbox mappings whose sends have finished, keeping every live queued or held send. */
export function pruneChatOutboxKeys(liveOutboxIds: ReadonlySet<string>): void {
  for (const id of recentChatOutboxIds) {
    if (liveOutboxIds.has(id)) recentChatOutboxIds.delete(id);
  }
  const current = Object.entries(readBoxKeys());
  const kept = current.filter(([id]) => liveOutboxIds.has(id) || recentChatOutboxIds.has(id));
  if (kept.length !== current.length) writeBoxKeys(kept);
}

function resolveChatDraftKey(outboxId: string, fallback: string): string {
  return readBoxKeys()[outboxId] ?? fallback;
}

interface RestoredChat {
  readonly text: string;
  readonly written: WrittenText | undefined;
  readonly attachments?: ReadonlyArray<AttachedFileItem> | undefined;
  readonly keepSeparate?: boolean | undefined;
  readonly answered?: AnsweredMessage | undefined;
}

function extractReplyById(
  reply: SavedReply | undefined,
  id: string,
): { readonly found: SavedReply; readonly remaining: SavedReply | undefined } | undefined {
  if (reply === undefined) return undefined;
  if (reply.id === id) {
    const { setAside, ...found } = reply;
    return { found, remaining: setAside };
  }
  const nested = extractReplyById(reply.setAside, id);
  if (nested === undefined) return undefined;
  return { found: nested.found, remaining: { ...reply, setAside: nested.remaining } };
}

function clearTemporarySeparate(
  targetKey: string,
  restoredId: string,
  shouldKeep: boolean | undefined,
): void {
  if (shouldKeep === true) return;
  const current = readReply(targetKey);
  if (current.id === restoredId && current.keepSeparate === true) {
    saveReply(targetKey, { ...current, keepSeparate: undefined });
  }
}

async function restoreTakenBackChat(
  targetKey: string,
  fallbackKey: string,
  restored: RestoredChat,
  useRemembered: boolean,
): Promise<void> {
  const parsed = useRemembered ? parseReminderDraftKey(targetKey) : undefined;
  if (parsed === undefined) {
    restoreChatText(targetKey, restored);
    return;
  }
  if (!isReminderCompleted(parsed.reminderId)) {
    restoreChatText(fallbackKey, restored);
    return;
  }
  const restoredId = newDraftId("reply");
  restoreChatText(targetKey, { ...restored, id: restoredId, keepSeparate: true });
  const status = await checkReminderDraft(parsed.reminderId, targetKey);
  if (status !== "orphaned") {
    clearTemporarySeparate(targetKey, restoredId, restored.keepSeparate);
    return;
  }
  const extracted = extractReplyById(readReply(targetKey), restoredId);
  if (extracted === undefined) return;
  const { found, remaining } = extracted;
  const ids = [found.id, ...(found.previousIds ?? [])];
  const hasPendingUploads = ids.some((id) => id !== undefined && isAttaching(id));
  saveReply(targetKey, remaining ?? EMPTY_REPLY);
  if (found.text.trim().length === 0 && found.attachments.length === 0 && !hasPendingUploads) {
    return;
  }
  noteMovedDraft(ids, fallbackKey);
  restoreChatText(fallbackKey, {
    id: found.id,
    previousIds: found.previousIds,
    text: found.text,
    written: found.written,
    attachments: found.attachments,
    answered: found.answered,
    keepSeparate: restored.keepSeparate === true || hasPendingUploads,
  });
}

interface CancelChatReply {
  readonly cancelled: boolean;
  readonly mayHaveBeenSent?: boolean;
  readonly body?: string;
  readonly written?: WrittenText;
  readonly attachments?: ReadonlyArray<AttachedFileItem>;
  readonly isShared?: boolean;
  readonly keepSeparate?: boolean;
  readonly answered?: AnsweredMessage;
  readonly keptUncertain?: boolean;
  readonly reopenedDraftInboxId?: string;
}

function restoredFromCancel(res: CancelChatReply, keepSeparate: boolean): RestoredChat {
  return {
    text: res.body ?? "",
    written: res.written,
    attachments: res.attachments,
    answered: res.answered,
    keepSeparate: res.keepSeparate === true || keepSeparate,
  };
}

/** Says why the text of a message does not go back to where it was written, or nothing if it does. */
function describeNotRestored(res: CancelChatReply): string | undefined {
  if (!res.cancelled) {
    return res.mayHaveBeenSent === true
      ? "Use Send again so these files are not posted twice"
      : "This message was already sent";
  }
  if (res.keptUncertain === true) return "Not sent again";
  return res.reopenedDraftInboxId === undefined ? undefined : WAITS_AS_DRAFT;
}

async function applyCancelledChat(
  outboxId: string,
  res: CancelChatReply,
  target: {
    readonly draftKey: string | undefined;
    readonly targetKey: string | undefined;
    readonly useRemembered: boolean;
    readonly isUncertain: boolean;
    readonly keepSeparate: boolean;
  },
): Promise<void> {
  const outcome = describeNotRestored(res);
  if (outcome !== undefined) {
    tell(outcome);
    return;
  }
  const isShared = res.isShared === true || isSharedChatSend(outboxId);
  forgetChatDraftKey(outboxId);
  forgetSharedChatSend(outboxId);
  const { attachments } = res;
  if (isShared || target.draftKey === undefined || target.targetKey === undefined) {
    tell(target.isUncertain ? "Removed from Unsent" : "Not sent");
  } else if (res.body !== undefined || (attachments !== undefined && attachments.length > 0)) {
    await restoreTakenBackChat(
      target.targetKey,
      target.draftKey,
      restoredFromCancel(res, target.keepSeparate),
      target.useRemembered,
    );
  }
}

/** Takes back an undelivered message and puts its text back where it was written, if anywhere. */
export async function takeBackChatMessage(
  outboxId: string,
  draftKey: string | undefined,
  options?: {
    readonly useRememberedBox?: boolean;
    readonly isUncertain?: boolean;
    readonly onlyPendingUndo?: boolean;
    readonly keepSeparate?: boolean;
  },
): Promise<void> {
  const useRemembered = options?.useRememberedBox === true;
  const targetKey =
    draftKey !== undefined && useRemembered ? resolveChatDraftKey(outboxId, draftKey) : draftKey;
  endTold(sendNoticeId(outboxId));
  try {
    const res = await callDaemonRpc<CancelChatReply>("chat.cancelMessage", {
      outboxId,
      ...(options?.onlyPendingUndo === true && { onlyPendingUndo: true }),
    });
    endReplyUndo(outboxId);
    await applyCancelledChat(outboxId, res, {
      draftKey,
      targetKey,
      useRemembered,
      isUncertain: options?.isUncertain === true,
      keepSeparate: options?.keepSeparate === true,
    });
  } catch (err) {
    showFailure(err, "Could not take the message back");
  }
}

/** Stops a message an agent was about to send. It waits in the inbox then, as a draft. */
export async function stopAgentMessage(outboxId: string): Promise<void> {
  try {
    const res = await callDaemonRpc<CancelledSend>("outbox.cancel", { outboxId });
    tell(describeCancel(res, true) ?? WAITS_AS_DRAFT);
  } catch (err) {
    showFailure(err, "Could not stop the message");
  }
}

function sendNoticeId(outboxId: string): string {
  return `chat-send:${outboxId}`;
}

/** Says a message is on its way that was written away from its chat, with a way to take it back. */
export function announceChatSend(
  outboxId: string,
  draftKey: string | undefined,
  label: string,
  options?: {
    readonly useRememberedBox?: boolean;
    readonly keepSeparate?: boolean;
    readonly isSentAtOnce?: boolean;
  },
): void {
  const onAction = () => void takeBackChatMessage(outboxId, draftKey, options);
  tell(label, {
    id: sendNoticeId(outboxId),
    ...(options?.isSentAtOnce !== true && { action: { label: "Undo", onAction } }),
  });
}

/** Sends a message again that was held back or failed. The message itself shows how that goes. */
export async function sendChatMessageAgain(outboxId: string): Promise<void> {
  try {
    const res = await callDaemonRpc<{ readonly state: string }>("chat.sendAgain", { outboxId });
    if (res.state === "confirmed") {
      forgetChatDraftKey(outboxId);
      forgetSharedChatSend(outboxId);
    }
    if (res.state === "pending_undo") forgetChatDraftKey(outboxId);
  } catch (err) {
    showFailure(err, "Could not send the message");
  }
}
