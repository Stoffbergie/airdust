import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ReminderOriginView } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";
import { messageMarkOf } from "@airdust/shared/mail/mailMessageId";

import { parseSaved, readRaw, writeRaw } from "../writing/drafts/draftStorage.ts";

const UNREAD_MAILBOX = /^(no|do[-_.]?not)[-_.]?reply/i;
const REMINDER_PREFIX = "reminder:";
const REMINDER_MAIL_TAG = ":mail:";
const MAIL_OUTBOX_KEYS_STORAGE = "mail-outbox-keys";

let completedReminderIds: ReadonlySet<string> = new Set();
const recentMailOutboxIds = new Set<string>();

/** Keeps the set of currently completed reminders so cancel/edit recovery knows which boxes exist. */
export function syncCompletedReminders(
  reminders: ReadonlyArray<{ readonly id: string; readonly completed: boolean }>,
): void {
  completedReminderIds = new Set(
    reminders.filter(({ completed }) => completed).map(({ id }) => id),
  );
}

/** Whether somebody else asked for it, in a place where they read an answer. */
export function hasSomeoneToTell(origin: ReminderOriginView | undefined): boolean {
  if (origin === undefined || origin.isOwn || origin.senderName.length === 0) return false;
  const isAnswered = origin.source === "mail" || isChatSource(origin.source);
  return isAnswered && !UNREAD_MAILBOX.test(origin.senderEmail);
}

/**
 * Ties each reminder draft to its exact origin message or chat destination so indexing a folder
 * mail keeps the same key while relinking to another message or chat never redirects the draft.
 */
export function buildReminderDraftKey(id: string, origin: ReminderOriginView | undefined): string {
  const encodedId = encodeURIComponent(id);
  if (origin === undefined) return `${REMINDER_PREFIX}${encodedId}`;
  if (origin.source === "mail") {
    return `${REMINDER_PREFIX}${encodedId}${REMINDER_MAIL_TAG}${messageMarkOf(origin.targetId)}`;
  }
  if (isChatSource(origin.source)) {
    const isTeamsChat = origin.source === "teams" && origin.isDirectMessage;
    const threadParentId = isTeamsChat ? "" : origin.threadParentId;
    const parentId = threadParentId ?? (origin.isDirectMessage ? "" : origin.targetId);
    return `${REMINDER_PREFIX}${encodedId}:${origin.source}:${origin.channelId ?? ""}:${parentId}`;
  }
  return `${REMINDER_PREFIX}${encodedId}`;
}

function decodeReminderId(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Reads the reminder id from any reminder draft key, plus the mail message mark for mail keys. */
export function parseReminderDraftKey(
  key: string,
): { readonly reminderId: string; readonly mailMark?: string | undefined } | undefined {
  if (!key.startsWith(REMINDER_PREFIX)) return undefined;
  const rest = key.slice(REMINDER_PREFIX.length);
  const sep = rest.indexOf(":");
  const rawId = sep < 0 ? rest : rest.slice(0, sep);
  const reminderId = decodeReminderId(rawId);
  if (reminderId.length === 0) return undefined;
  if (sep < 0) return { reminderId };
  const suffix = rest.slice(sep);
  if (suffix.startsWith(REMINDER_MAIL_TAG)) {
    const mailMark = suffix.slice(REMINDER_MAIL_TAG.length);
    return mailMark.length > 0 ? { reminderId, mailMark } : undefined;
  }
  return { reminderId };
}

/** Whether a reminder is currently present and completed in the loaded workspace snapshot. */
export function isReminderCompleted(reminderId: string): boolean {
  return completedReminderIds.has(reminderId);
}

/** Whether a reply still belongs to its reminder, or lost the message it answers there. */
export async function readReminderDraftStatus(
  reminderId: string,
  draftKey: string,
): Promise<"open" | "orphaned"> {
  if (!completedReminderIds.has(reminderId)) return "orphaned";
  const origin = await callDaemonRpc<ReminderOriginView | null>("reminders.getOrigin", {
    id: reminderId,
  });
  if (origin === null || !hasSomeoneToTell(origin)) return "orphaned";
  return buildReminderDraftKey(reminderId, origin) === draftKey ? "open" : "orphaned";
}

/** Checks whether a reminder can still open `draftKey`, distinguishing transient RPC errors. */
export async function checkReminderDraft(
  reminderId: string,
  draftKey: string,
): Promise<"open" | "orphaned" | "error"> {
  return readReminderDraftStatus(reminderId, draftKey).catch(() => "error" as const);
}

function readMailOutboxKeys(): Readonly<Record<string, string>> {
  return parseSaved<Readonly<Record<string, string>>>(readRaw(MAIL_OUTBOX_KEYS_STORAGE), {});
}

function writeMailOutboxKeys(entries: ReadonlyArray<readonly [string, string]>): void {
  writeRaw(
    MAIL_OUTBOX_KEYS_STORAGE,
    entries.length === 0 ? "" : JSON.stringify(Object.fromEntries(entries)),
  );
}

/** Remembers which non-thread box (such as a reminder reply) staged a live mail reply. */
export function rememberMailDraftKey(
  outboxId: string,
  inboxId: string,
  draftKey: string | undefined,
  state: string,
): void {
  if (draftKey === undefined || draftKey === `mail:${inboxId}` || state === "confirmed") return;
  recentMailOutboxIds.add(outboxId);
  const entries = Object.entries(readMailOutboxKeys()).filter(([id]) => id !== outboxId);
  writeMailOutboxKeys([...entries, [outboxId, draftKey]]);
}

export function resolveMailDraftKey(outboxId: string): string | undefined {
  return readMailOutboxKeys()[outboxId];
}

export function forgetMailDraftKey(outboxId: string): void {
  recentMailOutboxIds.delete(outboxId);
  const current = readMailOutboxKeys();
  if (!(outboxId in current)) return;
  writeMailOutboxKeys(Object.entries(current).filter(([id]) => id !== outboxId));
}

/** Drops mail outbox mappings whose sends have finished, keeping every live queued or held send. */
export function pruneMailOutboxKeys(liveOutboxIds: ReadonlySet<string>): void {
  for (const id of recentMailOutboxIds) {
    if (liveOutboxIds.has(id)) recentMailOutboxIds.delete(id);
  }
  const current = Object.entries(readMailOutboxKeys());
  const kept = current.filter(([id]) => liveOutboxIds.has(id) || recentMailOutboxIds.has(id));
  if (kept.length !== current.length) writeMailOutboxKeys(kept);
}

/** Resolves the eligible reminder target for editing a held mail reply, or nothing. */
export async function resolveEditReminderTarget(
  outboxId: string,
  isReply: boolean,
): Promise<{ readonly reminderId: string; readonly draftKey: string } | undefined> {
  if (!isReply) return undefined;
  const storedKey = resolveMailDraftKey(outboxId);
  const parsed = storedKey === undefined ? undefined : parseReminderDraftKey(storedKey);
  if (storedKey === undefined || parsed === undefined || !isReminderCompleted(parsed.reminderId)) {
    return undefined;
  }
  const status = await checkReminderDraft(parsed.reminderId, storedKey);
  return status === "open" ? { reminderId: parsed.reminderId, draftKey: storedKey } : undefined;
}
