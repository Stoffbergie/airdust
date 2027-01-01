// @effect-diagnostics cryptoRandomUUID:off
import { useMemo, useSyncExternalStore } from "react";

import type { AnsweredMessage, WrittenText } from "@airdust/contracts";

import type { EmailDraft, ForwardedOriginal } from "./composeHelpers.ts";
import {
  applyToDraftOrMoved,
  isAttaching,
  isDraftSending,
  noteEmailSaved,
  queueDiscardedFiles,
} from "./draftActivity.ts";
import { listSavedKeys, parseSaved, readRaw, subscribe, writeRaw } from "./draftStorage.ts";
import { type DraftText, isSameDraftText } from "./draftText.ts";
import type { DraftChat } from "./newMessage/draftRecipients.ts";
import { parseReminderDraftKey } from "./reminderDraftKey.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";

export const EMAILS_KEY = "emails";

/** Whether a reply goes to everyone, only to the sender, or to people chosen one by one. */
export type ReplyMode = "all" | "single" | "chosen";

/** Who gets a mail and what it is called, as lists the way they are typed. */
export interface MailPeople {
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
}

/** An unfinished reply, or the text typed in a chat. */
export interface SavedReply extends DraftText {
  /** Names the reply, for files that arrive late and for sending it once. */
  readonly id?: string | undefined;
  /** Earlier draft ids merged into this one so late uploads still land here. */
  readonly previousIds?: ReadonlyArray<string> | undefined;
  readonly replyMode: ReplyMode;
  /** Who gets it when they were chosen one by one. */
  readonly people?: MailPeople | undefined;
  /** True when the reply subject was edited away from the thread's default reply subject. */
  readonly hasCustomSubject?: boolean | undefined;
  readonly attachments: ReadonlyArray<AttachedFileItem>;
  readonly mayHaveBeenSent?: boolean | undefined;
  /** The mails this text was taken from, so that taking one out again does not add it twice. */
  readonly outboxIds?: ReadonlyArray<string> | undefined;
  /** Who it goes to, for lists that show the reply without its message. */
  readonly recipients?: string | undefined;
  /** The message this reply was started on, which stays the one it answers. */
  readonly answeredItemId?: string | undefined;
  /** The message a chat text answers with a quote, in an app whose replies stay in the chat. */
  readonly answered?: AnsweredMessage | undefined;
  /** The mail conversation id when a reply is saved under a non-thread key such as a reminder. */
  readonly mailInboxId?: string | undefined;
  /** True while the text is only an unedited ready-reply suggestion, never kept across restarts. */
  readonly isSuggested?: boolean | undefined;
  /** False when the signature is left out of this reply. */
  readonly withSignature?: boolean | undefined;
  /** True when moved from a new message with chosen recipients so Outbox keeps showing it. */
  readonly movedFromNew?: boolean | undefined;
  /** Keeps this draft separate from any set-aside draft on resend failure or a second Undo. */
  readonly keepSeparate?: boolean | undefined;
  /** An unfinished reply to another message or other people, which comes back after this one. */
  readonly setAside?: SavedReply | undefined;
}

/** An unfinished new email, kept until it is sent or discarded. */
export interface SavedEmail extends EmailDraft {
  readonly id: string;
  /** The mailbox it goes out from. Another one can have the same address. */
  readonly fromAccountId?: string | undefined;
  /** What a draft saved by an earlier version has instead. */
  readonly fromAddress?: string | undefined;
  /** Given for a message that goes out in a chat, which nobody is mailed. */
  readonly chat?: DraftChat | undefined;
}

/** A new email as the daemon hands it over: cancelled, or prepared for forwarding. */
export interface PreparedEmail {
  readonly kind: "new";
  readonly id: string;
  readonly accountId: string;
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly body: string;
  readonly written?: WrittenText | undefined;
  readonly mayHaveBeenSent?: boolean | undefined;
  readonly attachments: ReadonlyArray<AttachedFileItem>;
  readonly missingFiles?: ReadonlyArray<string> | undefined;
  readonly original?: ForwardedOriginal | undefined;
  readonly withSignature?: boolean | undefined;
}

/** A queued mail handed back by the daemon after its send was cancelled. */
export type CancelledMail =
  | ({ readonly kind: "reply"; readonly inboxId: string } & SavedReply)
  | PreparedEmail;

export interface SavedReplyEntry extends SavedReply {
  readonly draftKey: string;
  readonly inboxId: string;
  readonly reminderId?: string | undefined;
}

interface SavedDrafts {
  readonly emails: ReadonlyArray<SavedEmail>;
  readonly replies: ReadonlyArray<SavedReplyEntry>;
}

export const EMPTY_REPLY: SavedReply = { text: "", replyMode: "all", attachments: [] };
const NOT_FROM_OUTBOX = {
  mayHaveBeenSent: undefined,
  outboxIds: undefined,
  keepSeparate: undefined,
};
let listed: SavedDrafts | undefined;
subscribe(() => {
  listed = undefined;
});

export function readReply(key: string): SavedReply {
  return { ...EMPTY_REPLY, ...parseSaved(readRaw(key), EMPTY_REPLY) };
}

/** Whether anything was written in a reply, a file that is still being attached included. */
export function isStarted(reply: SavedReply): boolean {
  const ids = [reply.id, ...(reply.previousIds ?? [])];
  const hasFiles =
    reply.attachments.length > 0 || ids.some((id) => id !== undefined && isAttaching(id));
  return reply.text.length > 0 || hasFiles;
}

/** Whether a reply, or one set aside behind it during send staging, has unsent content. */
export function hasSavedReply(reply: SavedReply): boolean {
  return isStarted(reply) || (reply.setAside !== undefined && hasSavedReply(reply.setAside));
}

function hasBlankChosenPeople({ replyMode, people, hasCustomSubject }: SavedReply): boolean {
  return (
    replyMode === "chosen" &&
    hasCustomSubject !== true &&
    people !== undefined &&
    `${people.to}${people.cc}${people.bcc}`.trim() === ""
  );
}

/** Whether a reply stays with its message. Newer mail would change who was chosen to get it. */
export function isTied(reply: SavedReply): boolean {
  const isForChosen = reply.replyMode !== "all" && !hasBlankChosenPeople(reply);
  return isStarted(reply) || isForChosen || reply.answered !== undefined;
}

export function newDraftId(kind: "email" | "reply" | "compose"): string {
  return `${kind}-${crypto.randomUUID()}`;
}

export function saveReply(key: string, reply: SavedReply): boolean {
  const normalized =
    reply.movedFromNew === true &&
    ((reply.replyMode === "all" && reply.people === undefined) || hasBlankChosenPeople(reply))
      ? { ...reply, movedFromNew: undefined }
      : reply;
  const isBlank =
    !isTied(normalized) &&
    normalized.id === undefined &&
    normalized.answeredItemId === undefined &&
    normalized.setAside === undefined;
  const id = normalized.id ?? newDraftId("reply");
  return writeRaw(key, isBlank ? "" : JSON.stringify({ ...normalized, id }));
}

/** Adds files whose uploads ended to the reply they were meant for, also when it is set aside. */
function addFilesToReply(
  reply: SavedReply,
  id: string,
  files: ReadonlyArray<AttachedFileItem>,
): SavedReply | undefined {
  if (reply.id === id || reply.previousIds?.includes(id) === true) {
    return { ...reply, isSuggested: undefined, attachments: [...reply.attachments, ...files] };
  }
  const updated = reply.setAside && addFilesToReply(reply.setAside, id, files);
  return updated ? { ...reply, setAside: updated } : undefined;
}

export function readStartedReply(key: string): SavedReply {
  const reply = readReply(key);
  return isStarted(reply) || reply.movedFromNew === true ? reply : (reply.setAside ?? reply);
}

/**
 * Lets a reply without any text answer the newest message again, unless somebody was chosen to get
 * it. It keeps its id until it was accepted: its text may only have been cut to paste it back, and
 * another window may still be attaching a file to it.
 */
export function releaseEmptyReply(key: string): void {
  if (isDraftSending(key)) return;
  const reply = readReply(key);
  if (isTied(reply)) return;
  const next = reply.setAside;
  saveReply(key, next !== undefined && isTied(next) ? next : { ...EMPTY_REPLY, id: reply.id });
}

/** Ties a reply to the message shown since: its mail had not loaded yet, or has a new id. */
export function keepAnsweredMessage(
  key: string,
  answeredItemId: string | undefined,
  recipients: string | undefined,
): void {
  if (answeredItemId !== undefined) {
    const reply = readReply(key);
    saveReply(key, { ...reply, answeredItemId, recipients: recipients ?? reply.recipients });
  }
}

/** Whether the box with this key has anything written in it. */
export function useHasStartedReply(key: string): boolean {
  return useSyncExternalStore(subscribe, () => isStarted(readReply(key)));
}

/** Keeps an unfinished reply or chat text, and the message it answers, until it is sent. */
export function useSavedReply(key: string, openItemId?: string) {
  const raw = useSyncExternalStore(subscribe, () => readRaw(key));
  const reply = useMemo(() => ({ ...EMPTY_REPLY, ...parseSaved(raw, EMPTY_REPLY) }), [raw]);
  return {
    ...reply,
    update: (patch: Partial<SavedReply>) => {
      const reply = { ...readReply(key), ...patch, isSuggested: undefined };
      if (
        !isDraftSending(key) &&
        !isTied(reply) &&
        reply.setAside !== undefined &&
        isTied(reply.setAside)
      ) {
        saveReply(key, reply.setAside);
        return;
      }
      const next = isStarted(reply) ? reply : { ...reply, ...NOT_FROM_OUTBOX };
      const answeredItemId = next.answeredItemId ?? (isTied(next) ? openItemId : undefined);
      saveReply(key, { ...next, answeredItemId });
    },
    addFiles: (id: string, files: ReadonlyArray<AttachedFileItem>) => {
      if (files.length === 0) return;
      applyToDraftOrMoved(key, id, (boxKey) => {
        const next = addFilesToReply(readReply(boxKey), id, files);
        if (next !== undefined) saveReply(boxKey, next);
        return next !== undefined;
      });
    },
    clearSent: (sent: SavedReply) => {
      const current = readReply(key);
      const sentIds = new Set(sent.attachments.map((file) => file.id));
      const { text, written } = isSameDraftText(current, sent) ? EMPTY_REPLY : current;
      const attachments = current.attachments.filter((file) => !sentIds.has(file.id));
      const ofSentReply = {
        id: undefined,
        previousIds: undefined,
        answered: undefined,
        withSignature: undefined,
        movedFromNew: undefined,
        ...NOT_FROM_OUTBOX,
      };
      const rest = { ...current, ...ofSentReply, text, written, attachments };
      saveReply(key, isStarted(rest) ? rest : (current.setAside ?? EMPTY_REPLY));
    },
  };
}

export function readEmails(): ReadonlyArray<SavedEmail> {
  const emails = parseSaved<ReadonlyArray<SavedEmail>>(readRaw(EMAILS_KEY), []);
  return emails.filter((email) => !isEmptyEmail(email));
}

function writeEmails(emails: ReadonlyArray<SavedEmail>): void {
  writeRaw(EMAILS_KEY, emails.length === 0 ? "" : JSON.stringify(emails));
}

/** Returns the unfinished email that was edited last, among those that count. */
export function latestSavedEmail(
  isCounted: (email: SavedEmail) => boolean,
): SavedEmail | undefined {
  return readEmails().findLast((email) => !isDraftSending(email.id) && isCounted(email));
}

export function readSavedEmail(id: string): SavedEmail | undefined {
  return readEmails().find((email) => email.id === id);
}

/** Whether nothing is left in an email that would be worth keeping. */
export function isEmptyEmail(email: SavedEmail): boolean {
  const written = `${email.target}${email.cc}${email.bcc}${email.subject}${email.body}`;
  const hasFiles = email.attachments.length > 0 || isAttaching(email.id);
  return written.trim().length === 0 && !hasFiles && email.original === undefined;
}

/** Keeps one unfinished email as it was last saved, also when a late file was added to it. */
export function useSavedEmail(id: string): SavedEmail | undefined {
  const raw = useSyncExternalStore(subscribe, () => readRaw(EMAILS_KEY));
  return useMemo(
    () => parseSaved<ReadonlyArray<SavedEmail>>(raw, []).find((email) => email.id === id),
    [raw, id],
  );
}

export function removeSavedEmail(id: string): void {
  noteEmailSaved(id, false);
  writeEmails(readEmails().filter((email) => email.id !== id));
}

/** Removes an email draft if no text, files, or uploads remain after an upload settles. */
export function pruneEmptyEmail(id: string): void {
  const entry = parseSaved<ReadonlyArray<SavedEmail>>(readRaw(EMAILS_KEY), []).find(
    (e) => e.id === id,
  );
  if (entry !== undefined && isEmptyEmail(entry)) removeSavedEmail(id);
}

/** Saves an unfinished email, or forgets it once nothing is left in it. */
export function saveEmail(email: SavedEmail): void {
  const isSaved = !isEmptyEmail(email);
  noteEmailSaved(email.id, isSaved);
  const others = readEmails().filter((entry) => entry.id !== email.id);
  writeEmails(isSaved ? [...others, email] : others);
}

/** Adds files to an unfinished email whose uploads ended, unless it was sent or discarded. */
export function addFilesToEmail(id: string, files: ReadonlyArray<AttachedFileItem>): void {
  const current = readEmails();
  if (!current.some((email) => email.id === id)) return queueDiscardedFiles(id, files);
  writeEmails(
    current.map((email) =>
      email.id === id ? { ...email, attachments: [...email.attachments, ...files] } : email,
    ),
  );
}

/** Turns an email the daemon prepared into a draft for compose, without saving it. */
export function toEmailDraft(mail: PreparedEmail): SavedEmail {
  const { kind: _kind, accountId, to, missingFiles: _missing, ...rest } = mail;
  return { ...rest, fromAccountId: accountId, target: to };
}

function listReplyEntries(): ReadonlyArray<SavedReplyEntry> {
  const mailEntries = listSavedKeys("mail:")
    .filter((key) => !isDraftSending(key))
    .map((draftKey) => ({
      ...readStartedReply(draftKey),
      draftKey,
      inboxId: draftKey.slice("mail:".length),
    }));
  const reminderEntries = listSavedKeys("reminder:")
    .filter((key) => !isDraftSending(key))
    .flatMap((key) => {
      const parsed = parseReminderDraftKey(key);
      if (parsed?.mailMark === undefined) return [];
      const reply = readStartedReply(key);
      const inboxId = reply.mailInboxId ?? reply.answeredItemId ?? parsed.mailMark;
      return [{ ...reply, draftKey: key, inboxId, reminderId: parsed.reminderId }];
    });
  return [...mailEntries, ...reminderEntries].filter(
    (entry) => (isStarted(entry) || entry.movedFromNew === true) && entry.isSuggested !== true,
  );
}

function listDrafts(): SavedDrafts {
  return (listed ??= {
    emails: readEmails().filter((email) => !isDraftSending(email.id)),
    replies: listReplyEntries(),
  });
}

/** Lists unfinished new emails and replies. */
export function useSavedDrafts(): SavedDrafts {
  return useSyncExternalStore(subscribe, listDrafts);
}

/** Forgets the unfinished reply to one mail and returns what was in it. */
export function removeSavedReply(inboxId: string, draftKey?: string): CancelledMail {
  const key = draftKey ?? `mail:${inboxId}`;
  const { setAside, ...reply } = readStartedReply(key);
  saveReply(key, setAside ?? EMPTY_REPLY);
  return { kind: "reply", inboxId, ...reply };
}
