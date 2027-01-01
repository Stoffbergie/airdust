import {
  isNumberedMessageId,
  isSameMessage,
  type StoredMailIdentity,
} from "../../store/mailIdentity.ts";
import type { MailEnvelopeRecord } from "../mailReading.ts";
import { type ParsedEmlxMessage, readEmlxFile } from "./emlxParser.ts";
import {
  findEnvelopeIndex,
  readEnvelopesByMessageId,
  readEnvelopesByRowId,
  readMailStoreUuid,
  withEnvelopeIndex,
} from "./envelopeReader.ts";
import { mailboxDirectory, resolveEmlxPath } from "./mailPaths.ts";

/** A stored message and the file it was last read from. */
export interface StoredMailFile extends StoredMailIdentity {
  readonly body_ref: string | null;
}

/** A message as Apple Mail has it now, with its file when Mail keeps one. */
export interface CurrentMailMessage extends MailEnvelopeRecord {
  readonly emlxPath: string | undefined;
}

/** Describes a message of Apple Mail's index as if it were stored. */
export function toStoredMailFile(env: MailEnvelopeRecord): StoredMailFile {
  return {
    external_id: String(env.rowId),
    account_id: env.accountId,
    global_key: env.rfcMessageId,
    sender_email: env.senderEmail,
    created_at: env.dateReceivedMs,
    body_ref: null,
  };
}

/** Adds to messages of Apple Mail's index the files Mail keeps them in. */
export function withFiles(
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
  store: { readonly versionRoot: string; readonly storeUuid: string },
): Array<CurrentMailMessage> {
  return envelopes.map((env) => ({
    ...env,
    emlxPath: resolveEmlxPath({
      ...store,
      mailboxRelPath: mailboxDirectory(env.mailboxUrl),
      rowId: env.rowId,
    }),
  }));
}

/** Reads the message under its number, and its copies when that is not enough to find its file. */
function readCurrentCopies(
  message: StoredMailFile,
  mailRoot: string | undefined,
): Array<CurrentMailMessage> {
  try {
    const found = findEnvelopeIndex(mailRoot);
    if (found === undefined) return [];
    return withEnvelopeIndex(found.indexPath, (db) => {
      const store = { versionRoot: found.versionRoot, storeUuid: readMailStoreUuid(db) };
      const numbered = withFiles(readEnvelopesByRowId(db, [Number(message.external_id)]), store);
      const isFound = numbered.some(
        (env) => env.emlxPath !== undefined && isSameMessage(message, env),
      );
      if (isFound) return numbered;
      return [...numbered, ...withFiles(readEnvelopesByMessageId(db, [message.global_key]), store)];
    });
  } catch {
    return [];
  }
}

/** A `Message-ID` without the brackets and spaces that not every program writes. */
export function bareMessageId(messageId: string): string {
  const bare = /<([^<>]+)>/.exec(messageId)?.[1] ?? messageId;
  return bare.replace(/\s+/g, "");
}

const WELL_FORMED_MESSAGE_ID = /^<\s*[^<>\s][^<>]*>/;

/**
 * Whether a file says it is another message than the one Apple Mail has under its number, as it
 * does when Mail has numbered its messages anew but not yet renamed their files. Only a well-formed
 * Message-ID says so: Mail may write any other one differently in its index.
 */
export function isAnotherMessage(file: ParsedEmlxMessage, messageId: string): boolean {
  if (isNumberedMessageId(messageId) || !WELL_FORMED_MESSAGE_ID.test(file.messageId)) return false;
  return bareMessageId(file.messageId) !== bareMessageId(messageId);
}

/** Reads the file Apple Mail has under a message's number, unless it is another message. */
export function readMessageFile(
  emlxPath: string,
  messageId: string,
): ParsedEmlxMessage | undefined {
  const file = readEmlxFile(emlxPath);
  return file !== undefined && !isAnotherMessage(file, messageId) ? file : undefined;
}

/**
 * Whether a file says itself that it is the stored message. One without a Message-ID cannot, so it
 * only counts while Apple Mail is known to number its messages as when the file was read.
 */
function isFileOf(message: StoredMailFile, emlxPath: string, isNumberingKept: boolean): boolean {
  const file = readEmlxFile(emlxPath);
  if (file === undefined) return false;
  const isNamed =
    file.messageId === ""
      ? isNumberingKept
      : bareMessageId(file.messageId) === bareMessageId(message.global_key);
  return isNamed && file.from.toLowerCase().includes(message.sender_email.toLowerCase());
}

/** Finds the file of a stored message, as `findFileAmong` does. */
export function locateStoredMailFile(
  message: StoredMailFile,
  mailRoot?: string,
): string | undefined {
  return findFileAmong(readCurrentCopies(message, mailRoot))(message);
}

/**
 * Finds the files of stored messages: where Apple Mail keeps each one now, or another copy of it,
 * or else the file it was last read from. After Mail has rebuilt its index either can be another
 * message's, which is never returned, and neither is a file when both messages go by the same
 * Message-ID. The last known file is only opened when a message is asked for that needs it.
 */
export function findFileAmong(
  messages: ReadonlyArray<CurrentMailMessage>,
  { isNumberingKept }: { readonly isNumberingKept: boolean } = { isNumberingKept: false },
): (stored: StoredMailFile) => string | undefined {
  const current = new Map(messages.map((message) => [message.rowId, message]));
  return (stored) => {
    const live = current.get(Number(stored.external_id));
    if (live !== undefined && isSameMessage(stored, live)) {
      if (live.emlxPath !== undefined) return live.emlxPath;
    } else if (live?.rfcMessageId === stored.global_key) {
      return undefined;
    }
    const copy = messages.find(
      (other) =>
        other.emlxPath !== undefined &&
        isSameMessage(stored, other) &&
        readMessageFile(other.emlxPath, stored.global_key) !== undefined,
    );
    if (copy !== undefined) return copy.emlxPath;
    const { body_ref: lastFile } = stored;
    return lastFile !== null && isFileOf(stored, lastFile, isNumberingKept) ? lastFile : undefined;
  };
}
