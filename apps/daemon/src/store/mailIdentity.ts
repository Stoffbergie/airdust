// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { MailEnvelopeRecord } from "../adapters/mail/envelopeReader.ts";

/** What the store remembers of a message, enough to recognise it in Apple Mail's index. */
export interface StoredMailIdentity {
  readonly external_id: string;
  readonly account_id: string;
  readonly global_key: string;
  readonly sender_email: string;
  readonly created_at: number;
}

/** Whether a message has no Message-ID and goes by a number of Apple Mail's index instead. */
export function isNumberedMessageId(messageId: string): boolean {
  return /^<global-\d+@airdust\.local>$/.test(messageId);
}

/** A Message-ID without and with its brackets, because Apple Mail's index has both forms. */
export function messageIdForms(messageId: string): readonly [string, string] {
  const bare = messageId.trim().replace(/^<|>$/g, "");
  return [bare, `<${bare}>`];
}

function identityOf(
  accountId: string,
  messageId: string,
  senderEmail: string,
  receivedAt: number,
): string {
  return JSON.stringify([accountId, messageId, senderEmail.toLowerCase(), receivedAt]);
}

/** Names a stored message by what it is, whatever number it has. */
export function identityOfStored(stored: StoredMailIdentity): string {
  return identityOf(stored.account_id, stored.global_key, stored.sender_email, stored.created_at);
}

/** Names a message of Apple Mail's index the same way. */
export function identityOfCurrent(env: MailEnvelopeRecord): string {
  return identityOf(env.accountId, env.rfcMessageId, env.senderEmail, env.dateReceivedMs);
}

/**
 * Whether Apple Mail's row is the stored message. Its number alone does not say so, because a
 * rebuilt index gives the same numbers to other messages. Neither does its Message-ID, because
 * scanners and report senders use one for everything they send.
 */
export function isSameMessage(stored: StoredMailIdentity, env: MailEnvelopeRecord): boolean {
  return identityOfStored(stored) === identityOfCurrent(env);
}

/**
 * Whether two rows of Apple Mail's index are one mail, which each account and folder it is in has a
 * row for. Those can have come in at another moment, but the mail was sent at one.
 */
export function isSameMail(a: MailEnvelopeRecord, b: MailEnvelopeRecord): boolean {
  return (
    messageIdForms(a.rfcMessageId)[0] === messageIdForms(b.rfcMessageId)[0] &&
    a.senderEmail.toLowerCase() === b.senderEmail.toLowerCase() &&
    a.dateSent === b.dateSent
  );
}

/** Whether Apple Mail's row is the stored message with a Message-ID or sender Mail lacked before. */
export function isCompletedMessage(stored: StoredMailIdentity, env: MailEnvelopeRecord): boolean {
  const completed = {
    ...stored,
    global_key: isNumberedMessageId(stored.global_key) ? env.rfcMessageId : stored.global_key,
    sender_email: stored.sender_email || env.senderEmail,
  };
  return isSameMessage(completed, env);
}

function withFingerprint(rowId: string, identity: string): string {
  const hash = NodeCrypto.createHash("sha256").update(identity).digest("hex");
  return `${rowId}-${hash.slice(0, 16)}`;
}

/**
 * The id the app knows a stored message by. It says which message it is, so that a request made
 * with it later cannot mean another message that has taken over the row.
 */
export function shownMessageId(row: StoredMailIdentity & { readonly id: string }): string {
  return withFingerprint(row.id, identityOfStored(row));
}

/** The id the app knows a stored message by when it is only shown in Apple Mail's folder. */
export function shownFolderIdOfStored(stored: StoredMailIdentity): string {
  return withFingerprint(`folder-row-${stored.external_id}`, identityOfStored(stored));
}

/** The id the app knows a message in one of Apple Mail's folders by, told apart the same way. */
export function shownFolderMessageId(env: MailEnvelopeRecord): string {
  return withFingerprint(`folder-row-${String(env.rowId)}`, identityOfCurrent(env));
}
