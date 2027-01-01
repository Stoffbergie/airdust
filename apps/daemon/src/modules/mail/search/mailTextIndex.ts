// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import { sqlAll } from "../../../store/queryRows.ts";
import { type MailText, readMailText } from "../reading/mailText.ts";
import { type CurrentMailMessage, withFiles } from "../reading/storedMailFiles.ts";
import {
  type findEnvelopeIndex,
  isShownMail,
  readEnvelopesByRowId,
  readMailboxCatalog,
  readMailStoreUuid,
} from "../sync/envelopeReader.ts";
import {
  countMailComparisons,
  isMailWordIndexKept,
  withMailWordIndex,
  writeIndex,
} from "./mailWordIndex.ts";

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

/** Where Apple Mail keeps its mail, and the accounts whose mail may be read. */
export interface ReadableMail extends NonNullable<ReturnType<typeof findEnvelopeIndex>> {
  readonly accountIds: ReadonlyArray<string>;
}

/** A message whose text is not in the word index, as Apple Mail's index has it now. */
interface UnreadMail {
  readonly id: number;
  readonly globalId: number;
  readonly receivedAt: number;
  readonly summary: number | null;
  readonly failedReads: number;
}

interface ReadMail extends UnreadMail {
  readonly retryAt: number | null;
  readonly text: string;
}

let indexedState: string | undefined;

/** SQL for whether a message `m` is one to search, in an account that may be read. */
function isReadable(db: DatabaseSync, { accountIds }: ReadableMail): string {
  const mailboxes = readMailboxCatalog(db).filter(({ accountId }) =>
    accountIds.includes(accountId),
  );
  return isShownMail(db, mailboxes);
}

/**
 * Lists the newest messages to read: new ones, and those that had no file and may have one now.
 * This runs whenever Mail changes something, so it first finds those and only then looks at their
 * folders. The `+` and `NOT INDEXED` keep SQLite from going through all mail by date.
 */
function listUnreadMail(db: DatabaseSync, mail: ReadableMail): Array<UnreadMail> {
  return sqlAll<UnreadMail>(
    db,
    `SELECT m.ROWID AS id, m.global_message_id AS globalId, m.date_received AS receivedAt, m.summary,
            iif(known.global_id IS m.global_message_id AND known.received_at IS m.date_received
                  AND known.summary IS m.summary,
                coalesce(known.failed_reads, 0), 0) AS failedReads
     FROM messages m NOT INDEXED LEFT JOIN known_texts known ON known.id = m.ROWID
     WHERE m.ROWID IN (
         SELECT one.ROWID FROM messages one NOT INDEXED LEFT JOIN known_texts ON id = one.ROWID
         WHERE id IS NULL
           OR global_id IS NOT one.global_message_id
           OR received_at IS NOT one.date_received
           OR (failed_reads > 0 AND (known_texts.summary IS NOT one.summary OR retry_at <= ?)))
       AND ${isReadable(db, mail)}
     ORDER BY +m.date_received DESC LIMIT ${String(MAILS_PER_LIST)}`,
    Date.now(),
  );
}

/** Removes the words of mail that was deleted, moved to Trash or Junk, or may not be read now. */
function removeGoneTexts(db: DatabaseSync, mail: ReadableMail): void {
  const gone = sqlAll<{ readonly id: number }>(
    db,
    `SELECT id FROM known_texts LEFT JOIN messages m ON m.ROWID = id
     WHERE m.ROWID IS NULL OR NOT (${isReadable(db, mail)})`,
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

/** What was read of a message that is not complete counts, but its file is looked at again. */
function toReadMail(mail: UnreadMail, read: MailText | undefined): ReadMail {
  const { text = "", isComplete = false } = read ?? {};
  if (isComplete) return { ...mail, failedReads: 0, retryAt: null, text };
  const retryAfterMs = RETRY_AFTER_MS[mail.failedReads];
  return {
    ...mail,
    failedReads: mail.failedReads + 1,
    retryAt: retryAfterMs === undefined ? null : Date.now() + retryAfterMs,
    text,
  };
}

/** A message that cannot be read counts as missing, so that it never holds up the others. */
function tryReadText(message: CurrentMailMessage | undefined): MailText | undefined {
  if (message?.emlxPath === undefined) return undefined;
  try {
    return readMailText(readStartOfFile(message.emlxPath), message);
  } catch {
    return undefined;
  }
}

/** Reads the text of a few messages, and lets a search go first after each. */
async function readTexts(
  mails: ReadonlyArray<UnreadMail>,
  { indexPath, versionRoot }: ReadableMail,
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
    read.push(toReadMail(mail, tryReadText(messageById.get(mail.id))));
    await NodeTimersPromises.setImmediate();
  }
  return read;
}

/** Changes when Apple Mail does, or when other accounts may be read. */
function describeState({ accountIds }: ReadableMail): string {
  return [countMailComparisons(), ...accountIds].join(" ");
}

/**
 * Brings the text of mail in the word index up to date after Apple Mail or the accounts to read
 * changed, newest first. Only the first time that is all mail, so it works in short steps with
 * longer rests, and goes on where it was after a restart. `findMail` returns nothing once mail may
 * no longer be read. When the accounts change meanwhile, the next call does the rest.
 */
export async function indexNewMailTexts(findMail: () => ReadableMail | undefined): Promise<void> {
  const mail = findMail();
  if (mail === undefined) return;
  const state = describeState(mail);
  if (state === indexedState) return;
  indexedState = undefined;
  const canGoOn = () =>
    isMailWordIndexKept() && findMail()?.accountIds.join(" ") === mail.accountIds.join(" ");
  const change = <T>(work: (db: DatabaseSync, readable: ReadableMail) => T): T | undefined =>
    canGoOn()
      ? withMailWordIndex(mail.indexPath, (db) => work(db, mail), ANY_COMPARISON)
      : undefined;
  change(removeGoneTexts);
  let unread = change(listUnreadMail) ?? [];
  while (unread.length > 0) {
    for (let start = 0; start < unread.length; start += MAILS_PER_WRITE) {
      if (!canGoOn()) return;
      const startedAt = performance.now();
      const read = await readTexts(unread.slice(start, start + MAILS_PER_WRITE), mail);
      change((db) => writeTexts(db, read));
      await NodeTimersPromises.setTimeout(REST_PER_WORK * (performance.now() - startedAt));
    }
    unread = change(listUnreadMail) ?? [];
  }
  indexedState = state;
}
