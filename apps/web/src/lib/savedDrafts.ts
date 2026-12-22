import { toast } from "@ui-sdk/react/toast";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { EmailDraft, ForwardedOriginal } from "./composeHelpers.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";

const STORAGE_PREFIX = "airdust.draft.";
const EMAILS_KEY = "emails";
const LAST_FROM_KEY = "last-from";

/** Whether a reply goes to everyone or only to the sender. */
export type ReplyMode = "all" | "single";

/** An unfinished reply, or the text typed in a chat. */
export interface SavedReply {
  /** Names the reply once files are attached to it, so that late ones find it. */
  readonly id?: string | undefined;
  readonly text: string;
  readonly replyMode: ReplyMode;
  readonly attachments: ReadonlyArray<AttachedFileItem>;
  readonly mayHaveBeenSent?: boolean | undefined;
  /** The mails this text was taken from, so that taking one out again does not add it twice. */
  readonly outboxIds?: ReadonlyArray<string> | undefined;
  /** Who it goes to, for lists that show the reply without its message. */
  readonly recipients?: string | undefined;
  /** An unfinished reply to other people in the same thread, which comes back after this one. */
  readonly setAside?: SavedReply | undefined;
}

/** An unfinished new email, kept until it is sent or discarded. */
export interface SavedEmail extends EmailDraft {
  readonly id: string;
  readonly fromAddress: string;
}

/** A new email as the daemon hands it over: cancelled, or prepared for forwarding. */
export interface PreparedEmail {
  readonly kind: "new";
  readonly id: string;
  readonly accountAddress: string;
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly body: string;
  readonly mayHaveBeenSent?: boolean | undefined;
  readonly attachments: ReadonlyArray<AttachedFileItem>;
  readonly missingFiles?: ReadonlyArray<string> | undefined;
  readonly original?: ForwardedOriginal | undefined;
}

/** A queued mail handed back by the daemon after its send was cancelled. */
export type CancelledMail =
  | ({ readonly kind: "reply"; readonly inboxId: string } & SavedReply)
  | PreparedEmail;

interface SavedDrafts {
  readonly emails: ReadonlyArray<SavedEmail>;
  readonly replies: ReadonlyArray<SavedReply & { readonly inboxId: string }>;
}

const EMPTY_REPLY: SavedReply = { text: "", replyMode: "all", attachments: [] };
const NOT_FROM_OUTBOX = { mayHaveBeenSent: undefined, outboxIds: undefined };
const listeners = new Set<() => void>();
const memory = new Map<string, string>();
const sending = new Set<string>();
const uploads = new Map<string, ReadonlyArray<File>>();
let listed: SavedDrafts | undefined;

function readRaw(key: string): string {
  const held = memory.get(key);
  if (held !== undefined) return held;
  try {
    return window.localStorage.getItem(STORAGE_PREFIX + key) ?? "";
  } catch {
    return "";
  }
}

function writeRaw(key: string, raw: string): void {
  memory.set(key, raw);
  try {
    if (raw.length === 0) window.localStorage.removeItem(STORAGE_PREFIX + key);
    else window.localStorage.setItem(STORAGE_PREFIX + key, raw);
  } catch {
    void 0;
  }
  notify();
}

function notify(): void {
  listed = undefined;
  for (const listener of listeners) listener();
}

function parseSaved<T>(raw: string, fallback: T): T {
  if (raw.length === 0) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Hands over a draft. Until that has ended it cannot be sent again, also not from another view. */
export async function sendDraft<T>(id: string, send: () => Promise<T>): Promise<T> {
  sending.add(id);
  notify();
  try {
    return await send();
  } finally {
    sending.delete(id);
    notify();
  }
}

export function isDraftSending(id: string): boolean {
  return sending.has(id);
}

/** Whether a draft is being handed over. */
export function useIsSending(id: string): boolean {
  return useSyncExternalStore(subscribe, () => sending.has(id));
}

/** The files that are still being attached to a draft, on screen or not. */
export function readUploads(id: string): ReadonlyArray<File> {
  return uploads.get(id) ?? [];
}

export function setUploads(id: string, files: ReadonlyArray<File>): void {
  if (files.length === 0) uploads.delete(id);
  else uploads.set(id, files);
  notify();
}

/** Whether files are still being attached to a draft. */
export function useIsAttaching(id: string): boolean {
  return useSyncExternalStore(subscribe, () => uploads.has(id));
}

function readReply(key: string): SavedReply {
  return { ...EMPTY_REPLY, ...parseSaved(readRaw(key), EMPTY_REPLY) };
}

function isStarted(reply: SavedReply): boolean {
  return reply.text.length > 0 || reply.attachments.length > 0 || uploads.has(reply.id ?? "");
}

function saveReply(key: string, reply: SavedReply): void {
  const isBlank = !isStarted(reply) && reply.replyMode === "all" && reply.setAside === undefined;
  writeRaw(key, isBlank ? "" : JSON.stringify(reply));
}

function readStartedReply(key: string): SavedReply {
  const reply = readReply(key);
  return isStarted(reply) ? reply : (reply.setAside ?? reply);
}

/** Brings back the reply that was set aside when nothing is written in the current one. */
export function releaseEmptyReply(key: string): void {
  if (readReply(key).setAside !== undefined) saveReply(key, readStartedReply(key));
}

/** Adds files whose uploads ended to the reply they were meant for, also when it is set aside. */
function addFilesToReply(
  reply: SavedReply,
  id: string,
  files: ReadonlyArray<AttachedFileItem>,
): SavedReply {
  if (reply.id === id) return { ...reply, attachments: [...reply.attachments, ...files] };
  const { setAside } = reply;
  return setAside ? { ...reply, setAside: addFilesToReply(setAside, id, files) } : reply;
}

/** Keeps the unfinished text of one reply or chat box across navigation and restarts. */
export function useSavedReply(key: string) {
  const raw = useSyncExternalStore(subscribe, () => readRaw(key));
  const reply = useMemo(() => ({ ...EMPTY_REPLY, ...parseSaved(raw, EMPTY_REPLY) }), [raw]);
  return {
    ...reply,
    update: (patch: Partial<SavedReply>) => {
      const next = { ...readReply(key), ...patch };
      saveReply(key, isStarted(next) ? next : { ...next, ...NOT_FROM_OUTBOX });
    },
    addFiles: (id: string, files: ReadonlyArray<AttachedFileItem>) =>
      saveReply(key, addFilesToReply(readReply(key), id, files)),
    clearSent: (sent: Pick<SavedReply, "text" | "attachments">) => {
      const current = readReply(key);
      const sentIds = new Set(sent.attachments.map((file) => file.id));
      const text = current.text === sent.text ? "" : current.text;
      const attachments = current.attachments.filter((file) => !sentIds.has(file.id));
      const rest = { ...current, text, attachments, ...NOT_FROM_OUTBOX };
      saveReply(key, isStarted(rest) ? rest : (current.setAside ?? EMPTY_REPLY));
    },
  };
}

function readEmails(): ReadonlyArray<SavedEmail> {
  const emails = parseSaved<ReadonlyArray<SavedEmail>>(readRaw(EMAILS_KEY), []);
  return emails.filter((email) => !isEmptyEmail(email));
}

function writeEmails(emails: ReadonlyArray<SavedEmail>): void {
  writeRaw(EMAILS_KEY, emails.length === 0 ? "" : JSON.stringify(emails));
}

/** Returns the unfinished email that was edited last. */
export function latestSavedEmail(): SavedEmail | undefined {
  return readEmails().findLast((email) => !sending.has(email.id));
}

/** Whether nothing is left in an email that would be worth keeping. */
export function isEmptyEmail(email: SavedEmail): boolean {
  const written = `${email.target}${email.cc}${email.bcc}${email.subject}${email.body}`;
  const hasFiles = email.attachments.length > 0 || uploads.has(email.id);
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

/** Returns the address the user last sent a new email from. */
export function lastFromAddress(): string {
  return readRaw(LAST_FROM_KEY);
}

export function rememberFromAddress(address: string): void {
  writeRaw(LAST_FROM_KEY, address);
}

export function removeSavedEmail(id: string): void {
  writeEmails(readEmails().filter((email) => email.id !== id));
}

/** Saves an unfinished email, or forgets it once nothing is left in it. */
export function saveEmail(email: SavedEmail): void {
  const others = readEmails().filter((entry) => entry.id !== email.id);
  writeEmails(isEmptyEmail(email) ? others : [...others, email]);
}

/** Adds files to an unfinished email whose uploads ended, unless it was sent or discarded. */
export function addFilesToEmail(id: string, files: ReadonlyArray<AttachedFileItem>): void {
  const emails = readEmails().map((email) =>
    email.id === id ? { ...email, attachments: [...email.attachments, ...files] } : email,
  );
  writeEmails(emails);
}

/** Turns an email the daemon prepared into a draft for compose, without saving it. */
export function toEmailDraft(mail: PreparedEmail): SavedEmail {
  return {
    id: mail.id,
    fromAddress: mail.accountAddress,
    target: mail.to,
    cc: mail.cc,
    bcc: mail.bcc,
    subject: mail.subject,
    body: mail.body,
    attachments: mail.attachments,
    original: mail.original,
    mayHaveBeenSent: mail.mayHaveBeenSent,
  };
}

/** Whether two replies go to the same people, so that their texts may be joined. */
function isSameReply(a: SavedReply, b: SavedReply): boolean {
  return a.replyMode === b.replyMode;
}

/** Whether a reply, or one set aside behind it, already has the text of one of these mails. */
function hasTextOf(reply: SavedReply, outboxIds: ReadonlySet<string>): boolean {
  if (reply.outboxIds?.some((id) => outboxIds.has(id)) === true) return true;
  return reply.setAside !== undefined && hasTextOf(reply.setAside, outboxIds);
}

function listReplyIds(): ReadonlyArray<string> {
  const prefix = "mail:";
  let stored: Array<string> = [];
  try {
    stored = Object.keys(window.localStorage)
      .filter((key) => key.startsWith(STORAGE_PREFIX))
      .map((key) => key.slice(STORAGE_PREFIX.length));
  } catch {
    void 0;
  }
  return [...new Set([...stored, ...memory.keys()])]
    .filter((key) => key.startsWith(prefix) && !sending.has(key))
    .map((key) => key.slice(prefix.length));
}

function listDrafts(): SavedDrafts {
  listed ??= {
    emails: readEmails().filter((email) => !sending.has(email.id)),
    replies: listReplyIds()
      .map((inboxId) => ({ ...readStartedReply(`mail:${inboxId}`), inboxId }))
      .filter(isStarted),
  };
  return listed;
}

function withSetAside(reply: SavedReply): ReadonlyArray<SavedReply> {
  return reply.setAside === undefined ? [reply] : [reply, ...withSetAside(reply.setAside)];
}

/** Tells the daemon which files are still wanted, so that it does not clear them away as unused. */
export function useKeepSavedFiles(isLoaded: boolean): void {
  useEffect(() => {
    if (!isLoaded) return;
    const { emails } = listDrafts();
    const replies = listReplyIds().flatMap((id) => withSetAside(readReply(`mail:${id}`)));
    const files = [...emails, ...replies].flatMap(({ attachments }) => attachments);
    const originals = emails.flatMap(({ original }) => original ?? []);
    const ids = [...files, ...originals].map((file) => file.id);
    if (ids.length > 0) void callDaemonRpc("mail.keepFiles", { ids }).catch(() => undefined);
  }, [isLoaded]);
}

/** Lists unfinished new emails and replies. */
export function useSavedDrafts(): SavedDrafts {
  return useSyncExternalStore(subscribe, listDrafts);
}

/** Forgets the unfinished reply to one mail and returns what was in it. */
export function removeSavedReply(inboxId: string): CancelledMail {
  const { setAside, ...reply } = readStartedReply(`mail:${inboxId}`);
  saveReply(`mail:${inboxId}`, setAside ?? EMPTY_REPLY);
  return { kind: "reply", inboxId, ...reply };
}

/**
 * Puts a cancelled mail back where it was written, and returns it when it was a new email. A reply
 * goes in front of text typed since for the same people. A reply to other people is set aside. A
 * mail that is back already is left as it is now.
 */
export function restoreCancelledMail(mail: CancelledMail): SavedEmail | undefined {
  if (mail.kind === "new") {
    const saved = readEmails().find((entry) => entry.id === mail.id);
    if (saved !== undefined) return saved;
    const email = toEmailDraft(mail);
    saveEmail(email);
    return email;
  }
  const { kind: _kind, inboxId, ...cancelled } = mail;
  const key = `mail:${inboxId}`;
  releaseEmptyReply(key);
  const current = readReply(key);
  if (hasTextOf(current, new Set(cancelled.outboxIds))) return undefined;
  if (!isStarted(current)) saveReply(key, cancelled);
  else if (isSameReply(current, cancelled)) {
    saveReply(key, {
      ...current,
      text: [cancelled.text, current.text].filter((part) => part.length > 0).join("\n\n"),
      attachments: [...cancelled.attachments, ...current.attachments],
      outboxIds: [...(cancelled.outboxIds ?? []), ...(current.outboxIds ?? [])],
      mayHaveBeenSent: cancelled.mayHaveBeenSent === true || current.mayHaveBeenSent,
    });
  } else {
    saveReply(key, { ...cancelled, setAside: current });
    toast("Your other reply comes back after this one");
  }
  return undefined;
}
