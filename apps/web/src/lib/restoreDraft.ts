import { toast } from "@ui-sdk/react/toast";

import type { AnsweredMessage } from "@airdust/contracts";
import { isSameMailPeople } from "@airdust/shared/mailAddresses";
import { isSameShownMessage } from "@airdust/shared/mailMessageId";

import { type DraftText, joinDraftTexts } from "./draftText.ts";
import {
  type CancelledMail,
  EMPTY_REPLY,
  isStarted,
  isTied,
  type PreparedEmail,
  readEmails,
  readReply,
  releaseEmptyReply,
  type SavedEmail,
  type SavedReply,
  saveEmail,
  saveReply,
  toEmailDraft,
} from "./savedDrafts.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";

export const MAX_MERGED_BYTES = 20 * 1024 * 1024;

export function totalFileBytes(files: ReadonlyArray<AttachedFileItem>): number {
  return files.reduce((sum, file) => sum + file.sizeBytes, 0);
}

function appendSetAside(
  head: SavedReply | undefined,
  tail: SavedReply | undefined,
): SavedReply | undefined {
  if (head === undefined) return tail;
  if (tail === undefined) return head;
  return { ...head, setAside: appendSetAside(head.setAside, tail) };
}

/** Whether two replies answer the same message and people, so that their texts may be joined. */
function isSameReply(a: SavedReply, b: SavedReply): boolean {
  const samePeople =
    a.people === undefined || b.people === undefined
      ? a.people === b.people
      : isSameMailPeople(a.people, b.people);
  return (
    a.replyMode === b.replyMode &&
    samePeople &&
    isSameShownMessage(a.answeredItemId ?? "", b.answeredItemId ?? "")
  );
}

/** Whether a reply, or one set aside behind it, already has the text of one of these mails. */
function hasTextOf(reply: SavedReply, outboxIds: ReadonlySet<string>): boolean {
  if (reply.outboxIds?.some((id) => outboxIds.has(id)) === true) return true;
  return reply.setAside !== undefined && hasTextOf(reply.setAside, outboxIds);
}

function restoreEmail(mail: PreparedEmail): SavedEmail {
  const saved = readEmails().find((entry) => entry.id === mail.id) ?? toEmailDraft(mail);
  const email = { ...saved, mayHaveBeenSent: mail.mayHaveBeenSent ?? saved.mayHaveBeenSent };
  saveEmail(email);
  return email;
}

interface DraftAnswer {
  readonly answered?: AnsweredMessage | undefined;
}

/** Whether another message was picked to answer by now, also when nothing is written yet. */
function hasOtherAnswer(message: DraftAnswer, { answered }: SavedReply): boolean {
  return answered !== undefined && answered.messageId !== message.answered?.messageId;
}

function mustKeepSeparate(
  message: DraftAnswer & {
    readonly id?: string | undefined;
    readonly setAside?: SavedReply | undefined;
    readonly keepSeparate?: boolean | undefined;
  },
  msgFiles: ReadonlyArray<AttachedFileItem>,
  current: SavedReply,
): boolean {
  if (!isStarted(current)) return false;
  if (
    message.answered?.messageId !== current.answered?.messageId ||
    message.keepSeparate === true ||
    current.keepSeparate === true ||
    message.setAside !== undefined
  ) {
    return true;
  }
  if (message.id !== undefined && (msgFiles.length > 0 || current.attachments.length > 0)) {
    return true;
  }
  return (
    msgFiles.length > 0 &&
    current.attachments.length > 0 &&
    totalFileBytes([...msgFiles, ...current.attachments]) > MAX_MERGED_BYTES
  );
}

function resolveKeepSeparate(
  keepSeparate: boolean | undefined,
  current: SavedReply,
  setAside: SavedReply | undefined,
): true | undefined {
  return (keepSeparate === true || current.keepSeparate === true) && setAside !== undefined
    ? true
    : undefined;
}

function resolveRestoredSuggested(
  current: SavedReply,
  setAside: SavedReply | undefined,
  draftSuggested: boolean | undefined,
): true | undefined {
  return !isStarted(current) && setAside === undefined && draftSuggested === true
    ? true
    : undefined;
}

/**
 * Puts a text and its files back in the box it was written in, in front of any typed since. The id
 * it had keeps it from being posted twice when the answer to sending it got lost.
 */
export function restoreChatText(
  key: string,
  message: DraftText & {
    readonly id?: string | undefined;
    readonly previousIds?: ReadonlyArray<string> | undefined;
    readonly attachments?: ReadonlyArray<AttachedFileItem> | undefined;
    readonly setAside?: SavedReply | undefined;
    readonly keepSeparate?: boolean | undefined;
    readonly isSuggested?: boolean | undefined;
    readonly answered?: AnsweredMessage | undefined;
  },
): void {
  const { keepSeparate, isSuggested: draftSuggested, ...draft } = message;
  const current = readReply(key);
  const nextId = draft.id ?? current.id;
  const mergedIds = [
    ...(draft.previousIds ?? []),
    ...(current.previousIds ?? []),
    ...(current.id !== undefined && current.id !== nextId ? [current.id] : []),
  ];
  const previousIds = mergedIds.length > 0 ? [...new Set(mergedIds)] : undefined;
  const msgFiles = draft.attachments ?? [];
  if (hasOtherAnswer(message, current) || mustKeepSeparate(message, msgFiles, current)) {
    const setAside = appendSetAside(draft.setAside, current);
    saveReply(key, {
      ...EMPTY_REPLY,
      ...draft,
      attachments: msgFiles,
      id: draft.id,
      keepSeparate: keepSeparate === true ? true : undefined,
      isSuggested: undefined,
      setAside,
    });
    return;
  }
  const joined = joinDraftTexts([draft, current], "plain");
  const setAside = appendSetAside(draft.setAside, current.setAside);
  saveReply(key, {
    ...current,
    ...joined,
    answered: draft.answered,
    attachments: [...msgFiles, ...current.attachments],
    id: nextId,
    previousIds,
    keepSeparate: resolveKeepSeparate(keepSeparate, current, setAside),
    isSuggested: resolveRestoredSuggested(current, setAside, draftSuggested),
    setAside,
  });
}

function mergeSameReply(key: string, current: SavedReply, cancelled: SavedReply): void {
  saveReply(key, {
    withSignature: cancelled.withSignature,
    ...current,
    ...joinDraftTexts([cancelled, current], "markdown"),
    attachments: [...cancelled.attachments, ...current.attachments],
    outboxIds: [...(cancelled.outboxIds ?? []), ...(current.outboxIds ?? [])],
    mayHaveBeenSent: cancelled.mayHaveBeenSent === true || current.mayHaveBeenSent,
    isSuggested: undefined,
  });
}

function withRestoredInboxId(
  reply: SavedReply,
  inboxId: string,
  draftKey: string | undefined,
): SavedReply {
  if (draftKey === undefined || draftKey.startsWith("mail:") || inboxId.length === 0) return reply;
  return { ...reply, mailInboxId: reply.mailInboxId ?? inboxId };
}

function setAsideOnInactive(current: SavedReply, cancelled: SavedReply): SavedReply | undefined {
  return isTied(current) && !isSameReply(current, cancelled) ? current : current.setAside;
}

/**
 * Puts a cancelled mail back where it was written, and returns it when it was a new email. A reply
 * goes in front of text typed since for the same message and people. Any other text is set aside. A
 * mail that is back already is left as it is now. `draftKey` names the box of a reply that was not
 * written in its thread.
 */
export function restoreCancelledMail(
  mail: CancelledMail,
  draftKey?: string,
): SavedEmail | undefined {
  if (mail.kind === "new") return restoreEmail(mail);
  const { kind: _kind, inboxId, ...rawCancelled } = mail;
  const key = draftKey ?? `mail:${inboxId}`;
  const cancelled = withRestoredInboxId(rawCancelled, inboxId, draftKey);
  releaseEmptyReply(key);
  const current = readReply(key);
  const isActive = isStarted(current) || current.movedFromNew === true;
  const isStillThere = cancelled.id !== undefined && cancelled.id === current.id;
  if (isStillThere && isActive) {
    const mayHaveBeenSent = cancelled.mayHaveBeenSent ?? current.mayHaveBeenSent;
    saveReply(key, { ...current, mayHaveBeenSent });
    return undefined;
  }
  if (hasTextOf(current, new Set(cancelled.outboxIds))) return undefined;
  if (!isActive) saveReply(key, { ...cancelled, setAside: setAsideOnInactive(current, cancelled) });
  else if (isSameReply(current, cancelled)) mergeSameReply(key, current, cancelled);
  else {
    saveReply(key, { ...cancelled, setAside: current });
    toast("Your other reply comes back after this one");
  }
  return undefined;
}
