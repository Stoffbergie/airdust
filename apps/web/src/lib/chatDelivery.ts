import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { WrittenText } from "@airdust/contracts";

import { parseSaved, readRaw, writeRaw } from "./draftStorage.ts";
import {
  checkReminderDraft,
  isReminderCompleted,
  parseReminderDraftKey,
} from "./reminderDraftKey.ts";
import { restoreChatText } from "./restoreDraft.ts";
import { EMPTY_REPLY, readReply, saveReply } from "./savedDrafts.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";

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
  const shared = readSharedOutboxIds();
  const keptShared = shared.filter((id) => liveOutboxIds.has(id) || recentChatOutboxIds.has(id));
  if (keptShared.length !== shared.length) writeSharedOutboxIds(keptShared);
}

function resolveChatDraftKey(outboxId: string, fallback: string): string {
  return readBoxKeys()[outboxId] ?? fallback;
}

async function relocateIfOrphaned(
  reminderId: string,
  reminderKey: string,
  fallbackKey: string,
  restored: { readonly text: string; readonly written: WrittenText | undefined },
): Promise<void> {
  const status = await checkReminderDraft(reminderId, reminderKey);
  if (status !== "orphaned") return;
  const saved = readReply(reminderKey);
  if (saved.text === restored.text) saveReply(reminderKey, EMPTY_REPLY);
  restoreChatText(fallbackKey, restored);
}

async function restoreTakenBackChat(
  targetKey: string,
  fallbackKey: string,
  restored: { readonly text: string; readonly written: WrittenText | undefined },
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
  restoreChatText(targetKey, restored);
  await relocateIfOrphaned(parsed.reminderId, targetKey, fallbackKey, restored);
}

/** Takes back an undelivered message and puts its text back where it was written, if anywhere. */
export async function takeBackChatMessage(
  outboxId: string,
  draftKey: string | undefined,
  options?: { readonly useRememberedBox?: boolean; readonly isUncertain?: boolean },
): Promise<void> {
  const useRemembered = options?.useRememberedBox === true;
  const targetKey =
    draftKey !== undefined && useRemembered ? resolveChatDraftKey(outboxId, draftKey) : draftKey;
  try {
    const res = await callDaemonRpc<{
      readonly cancelled: boolean;
      readonly body?: string;
      readonly written?: WrittenText;
    }>("chat.cancelMessage", { outboxId });
    if (!res.cancelled) {
      toast("This message was already sent");
      return;
    }
    const isShared = isSharedChatSend(outboxId);
    forgetChatDraftKey(outboxId);
    forgetSharedChatSend(outboxId);
    const { body, written } = res;
    if (isShared || draftKey === undefined || targetKey === undefined) {
      toast(options?.isUncertain === true ? "Removed from Unsent" : "Not sent");
    } else if (body !== undefined) {
      await restoreTakenBackChat(targetKey, draftKey, { text: body, written }, useRemembered);
    }
  } catch (err) {
    toastRpcError(err, "Could not take the message back");
  }
}

/** Says a message is on its way, while it can still be taken back. */
export function announceChatSend(
  outboxId: string,
  draftKey: string | undefined,
  label: string,
  options?: { readonly useRememberedBox?: boolean; readonly isUncertain?: boolean },
): void {
  toast(label, {
    action: {
      label: "Undo",
      onAction: () => void takeBackChatMessage(outboxId, draftKey, options),
    },
  });
}

/** Sends a message again that was held back or failed. */
export async function sendChatMessageAgain(
  outboxId: string,
  draftKey: string,
  options?: { readonly isUncertain?: boolean },
): Promise<void> {
  try {
    const res = await callDaemonRpc<{ readonly state: string }>("chat.sendAgain", { outboxId });
    if (res.state === "confirmed") {
      forgetChatDraftKey(outboxId);
      forgetSharedChatSend(outboxId);
      toast("This message had already arrived");
    }
    if (res.state === "pending_undo") {
      forgetChatDraftKey(outboxId);
      announceChatSend(
        outboxId,
        isSharedChatSend(outboxId) ? undefined : draftKey,
        "Sending message…",
        options,
      );
    }
  } catch (err) {
    toastRpcError(err, "Could not send the message");
  }
}
