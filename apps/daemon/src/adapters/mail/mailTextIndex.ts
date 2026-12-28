// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import { sqlAll } from "../../store/queryRows.ts";
import { foldText } from "../../store/searchText.ts";
import {
  type findEnvelopeIndex,
  isShownMail,
  readEnvelopesByRowId,
  readMailboxCatalog,
  readMailStoreUuid,
} from "./envelopeReader.ts";
import { readMailText } from "./mailText.ts";
import {
  countMailComparisons,
  isMailWordIndexKept,
  withMailWordIndex,
  writeIndex,
} from "./mailWordIndex.ts";
import { type CurrentMailMessage, withFiles } from "./storedMailFiles.ts";

const MAILS_PER_LIST = 1000;
const MAILS_PER_WRITE = 50;
/** Text comes before attachments, so a file with large ones is not read to its end. */
const MAX_BYTES_READ = 1_000_000;
/** How much longer the first build rests than it works. */
const REST_PER_WORK = 3;
const MINUTE_MS = 60_000;
/** The words of subjects and senders need not be compared again for this. */
const ANY_COMPARISON = 0;
/** When to look again for a file that was missing, if Mail changes something by then. */
const RETRY_AFTER_MS = [1, 10, 60, 24 * 60, 7 * 24 * 60].map((minutes) => minutes * MINUTE_MS);

type MailFolder = NonNullable<ReturnType<typeof findEnvelopeIndex>>;

/** A message whose text is not in the word index, as Apple Mail's index has it now. */
interface UnreadMail {
  readonly id: number;
  readonly globalId: number;
  readonly receivedAt: number;
  readonly summary: number | null;
  readonly failedReads: number;
  readonly hasEarlierMail: number;
}

interface ReadMail extends UnreadMail {
  readonly retryAt: number | null;
  readonly text: string;
}

let indexedComparison: number | undefined;

/**
 * Lists the newest messages to read: new ones, and those that had no file and may have one now.
 * This runs whenever Mail changes something, so it first finds those and only then looks at their
 * folders. The `+` and `NOT INDEXED` keep SQLite from going through all mail by date.
 */
function listUnreadMail(db: DatabaseSync): Array<UnreadMail> {
  return sqlAll<UnreadMail>(
    db,
    `SELECT m.ROWID AS id, m.global_message_id AS globalId, m.date_received AS receivedAt, m.summary,
            iif(known.summary IS m.summary, coalesce(known.failed_reads, 0), 0) AS failedReads,
            EXISTS (SELECT 1 FROM messages earlier
              WHERE earlier.conversation_id = m.conversation_id AND m.conversation_id > 0
                AND +earlier.date_received < m.date_received
                AND +earlier.deleted = 0) AS hasEarlierMail
     FROM messages m NOT INDEXED LEFT JOIN known_texts known ON known.id = m.ROWID
     WHERE m.ROWID IN (
         SELECT one.ROWID FROM messages one NOT INDEXED LEFT JOIN known_texts ON id = one.ROWID
         WHERE id IS NULL
           OR global_id IS NOT one.global_message_id
           OR received_at IS NOT one.date_received
           OR (failed_reads > 0 AND (known_texts.summary IS NOT one.summary OR retry_at <= ?)))
       AND ${isShownMail(db, readMailboxCatalog(db))}
     ORDER BY +m.date_received DESC LIMIT ${String(MAILS_PER_LIST)}`,
    Date.now(),
  );
}

/** Removes the words of mail that was deleted, or moved to Trash or Junk. No search shows it. */
function removeGoneTexts(db: DatabaseSync): void {
  const gone = sqlAll<{ readonly id: number }>(
    db,
    `SELECT id FROM known_texts WHERE NOT EXISTS (
       SELECT 1 FROM messages m WHERE m.ROWID = id AND ${isShownMail(db, readMailboxCatalog(db))})`,
  ).map(({ id }) => id);
  if (gone.length === 0) return;
  const isGone = "IN (SELECT value FROM json_each(?))";
  writeIndex(db, `DELETE FROM words_texts WHERE rowid ${isGone}`, gone);
  writeIndex(db, `DELETE FROM known_texts WHERE id ${isGone}`, gone);
}

function writeTexts(db: DatabaseSync, mails: ReadonlyArray<ReadMail>): void {
  writeIndex(
    db,
    `REPLACE INTO words_texts (rowid, text) SELECT value ->> 'id', value ->> 'text' FROM json_each(?)`,
    mails,
  );
  writeIndex(
    db,
    `REPLACE INTO known_texts (id, global_id, received_at, summary, failed_reads, retry_at)
     SELECT value ->> 'id', value ->> 'globalId', value ->> 'receivedAt', value ->> 'summary',
            value ->> 'failedReads', value ->> 'retryAt' FROM json_each(?)`,
    mails.map(({ text: _text, ...known }) => known),
  );
}

function readStartOfFile(path: string): Buffer {
  const file = NodeFS.openSync(path, "r");
  try {
    const start = Buffer.allocUnsafe(Math.min(NodeFS.fstatSync(file).size, MAX_BYTES_READ));
    return start.subarray(0, NodeFS.readSync(file, start));
  } finally {
    NodeFS.closeSync(file);
  }
}

function toReadMail(mail: UnreadMail, text: string | undefined): ReadMail {
  if (text !== undefined) return { ...mail, failedReads: 0, retryAt: null, text: foldText(text) };
  const retryAfterMs = RETRY_AFTER_MS[mail.failedReads];
  return {
    ...mail,
    failedReads: mail.failedReads + 1,
    retryAt: retryAfterMs === undefined ? null : Date.now() + retryAfterMs,
    text: "",
  };
}

/** A message that cannot be read counts as missing, so that it never holds up the others. */
function tryReadText(
  mail: UnreadMail,
  message: CurrentMailMessage | undefined,
): string | undefined {
  if (message?.emlxPath === undefined) return undefined;
  try {
    return readMailText(readStartOfFile(message.emlxPath), {
      messageId: message.rfcMessageId,
      hasEarlierMail: mail.hasEarlierMail === 1,
    });
  } catch {
    return undefined;
  }
}

/** Reads the text of a few messages, and lets a search go first after each. */
async function readTexts(
  mails: ReadonlyArray<UnreadMail>,
  { indexPath, versionRoot }: MailFolder,
): Promise<Array<ReadMail>> {
  const ids = mails.map(({ id }) => id);
  const messages = withMailWordIndex(
    indexPath,
    (db) =>
      withFiles(readEnvelopesByRowId(db, ids), { versionRoot, storeUuid: readMailStoreUuid(db) }),
    ANY_COMPARISON,
  );
  const messageById = new Map(messages.map((message) => [message.rowId, message]));
  const read: Array<ReadMail> = [];
  for (const mail of mails) {
    read.push(toReadMail(mail, tryReadText(mail, messageById.get(mail.id))));
    await NodeTimersPromises.setImmediate();
  }
  return read;
}

/**
 * Brings the text of mail in the word index up to date after Apple Mail changed, newest first. Only
 * the first time that is all mail, so it works in short steps with longer rests, and goes on where
 * it was after a restart. `findMail` returns nothing once mail may no longer be read.
 */
export async function indexNewMailTexts(findMail: () => MailFolder | undefined): Promise<void> {
  const comparison = countMailComparisons();
  if (comparison === indexedComparison) return;
  const change = <T>(work: (db: DatabaseSync) => T): T | undefined => {
    const found = isMailWordIndexKept() ? findMail() : undefined;
    return found && withMailWordIndex(found.indexPath, work, ANY_COMPARISON);
  };
  let unread = change(listUnreadMail) ?? [];
  if (unread.length > 0) change(removeGoneTexts);
  while (unread.length > 0) {
    for (let start = 0; start < unread.length; start += MAILS_PER_WRITE) {
      const startedAt = performance.now();
      const found = findMail();
      if (found === undefined) return;
      const read = await readTexts(unread.slice(start, start + MAILS_PER_WRITE), found);
      change((db) => writeTexts(db, read));
      await NodeTimersPromises.setTimeout(REST_PER_WORK * (performance.now() - startedAt));
    }
    unread = change(listUnreadMail) ?? [];
  }
  indexedComparison = comparison;
}
