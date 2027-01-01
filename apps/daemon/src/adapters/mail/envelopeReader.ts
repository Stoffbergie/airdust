// @effect-diagnostics nodeBuiltinImport:off
import type { DatabaseSync } from "node:sqlite";

import {
  identityOfCurrent,
  identityOfStored,
  isCompletedMessage,
  type StoredMailIdentity,
} from "../../store/mailIdentity.ts";
import { hasTable, sqlAll, sqlGet } from "../../store/queryRows.ts";
import { buildMailboxCatalog, type CatalogMailbox, parseMailboxUrl } from "./mailboxCatalog.ts";
import { decodeMimeHeaderWord, nameSender } from "./mailSyncHelpers.ts";
import { readNewestRowIds } from "./newestMailReader.ts";
import { readInParts } from "./readInParts.ts";

export { findEnvelopeIndex, resolveEmlxPath } from "./mailPaths.ts";
export { withEnvelopeIndex } from "./sharedEnvelopeIndex.ts";

/** One envelope metadata row projected read-only from Apple Mail's `Envelope Index`. */
export interface MailEnvelopeRecord {
  readonly rowId: number;
  readonly rfcMessageId: string;
  /** Apple Mail's number of the conversation, or `0` and the row id for a message in none. */
  readonly conversationId: string;
  readonly accountId: string;
  readonly mailboxUrl: string;
  readonly senderName: string;
  readonly senderEmail: string;
  readonly subject: string;
  readonly summary: string;
  readonly dateReceivedMs: number;
  /** When its sender says it was sent, in the numbers of Apple Mail. Zero when that is unknown. */
  readonly dateSent: number;
  readonly read: boolean;
  readonly flagged: boolean;
  readonly inInbox: boolean;
  readonly inSent: boolean;
}

interface RawEnvelopeRow {
  readonly rowId: number;
  readonly globalId: number;
  readonly convId: number;
  readonly dateReceived: number;
  readonly dateSent: number;
  readonly read: number;
  readonly flagged: number;
  readonly mailboxUrl: string;
  readonly senderEmail: string;
  readonly senderName: string;
  readonly subjectPrefix: string;
  readonly subject: string;
  readonly summary: string;
  readonly rfcMessageId: string;
  readonly inInbox: number;
  readonly inSent: number;
}

const UNSYNCED_ROLES: ReadonlySet<CatalogMailbox["role"]> = new Set(["trash", "junk", "drafts"]);
const PER_ACCOUNT_LIMIT = 400;

/** How long work nobody waits for may hold up the daemon while Apple Mail has its index locked. */
export const BACKGROUND_LOCK_WAIT_MS = 100;

function toEnvelopeRecord(row: RawEnvelopeRow): MailEnvelopeRecord | undefined {
  const accountId = parseMailboxUrl(row.mailboxUrl)?.accountId;
  if (accountId === undefined) return undefined;
  const rawDateMs = row.dateReceived > 1e11 ? row.dateReceived : row.dateReceived * 1000;
  const isPlausibleDate = rawDateMs >= 0 && rawDateMs <= 4_102_444_800_000;
  return {
    rowId: row.rowId,
    rfcMessageId: row.rfcMessageId || `<global-${String(row.globalId)}@airdust.local>`,
    conversationId: row.convId > 0 ? String(row.convId) : `0${String(row.rowId)}`,
    accountId,
    mailboxUrl: row.mailboxUrl,
    senderName: nameSender(row.senderName, row.senderEmail),
    senderEmail: row.senderEmail,
    subject: decodeMimeHeaderWord(`${row.subjectPrefix}${row.subject}`),
    summary: row.summary.trim(),
    dateReceivedMs: isPlausibleDate ? rawDateMs : 0,
    dateSent: row.dateSent,
    read: row.read === 1,
    flagged: row.flagged === 1,
    inInbox: row.inInbox === 1,
    inSent: row.inSent === 1,
  };
}

/** SQL for whether a message is in one of the mailboxes, by location or Gmail label. */
export function isInMailboxes(db: DatabaseSync, mailboxes: ReadonlyArray<CatalogMailbox>): string {
  const ids = mailboxes.map((mailbox) => mailbox.rowId).join(",");
  const labelled = hasTable(db, "labels")
    ? ` OR EXISTS (SELECT 1 FROM labels l
          WHERE l.message_id = m.ROWID AND l.mailbox_id IN (${ids}))`
    : "";
  return `(m.mailbox IN (${ids})${labelled})`;
}

/** SQL for a column of a message `m` that not every version of Apple Mail has. */
function columnOrElse(db: DatabaseSync, name: string, missing: string): string {
  const column = sqlGet(db, `SELECT 1 FROM pragma_table_info('messages') WHERE name = ?`, name);
  return column === undefined ? missing : `coalesce(m.${name}, ${missing})`;
}

/** The "Re: " or "Fwd: " that Apple Mail keeps apart from the subject, for a message `m`. */
export function subjectPrefixOf(db: DatabaseSync): string {
  return columnOrElse(db, "subject_prefix", "''");
}

/**
 * SQL for when a message `m` was sent, in milliseconds, or when it came in while that is unknown.
 * Apple Mail keeps either in seconds or in milliseconds.
 */
export function sentAtMsOf(db: DatabaseSync): string {
  const sentAt = `coalesce(nullif(${columnOrElse(db, "date_sent", "0")}, 0), m.date_received)`;
  return `(${sentAt} * iif(${sentAt} > 1e11, 1, 1000))`;
}

function envelopeSelect(db: DatabaseSync, inInbox: string): string {
  const sentMailboxes = readMailboxCatalog(db).filter(({ role }) => role === "sent");
  return `
  SELECT m.ROWID AS rowId, m.global_message_id AS globalId, m.conversation_id AS convId,
         m.date_received AS dateReceived, ${columnOrElse(db, "date_sent", "0")} AS dateSent, m.read, m.flagged, mb.url AS mailboxUrl,
         coalesce(a.address, '') AS senderEmail,
         coalesce(nullif(trim(a.comment), ''), nullif(trim(a.address), ''), 'Unknown') AS senderName,
         ${subjectPrefixOf(db)} AS subjectPrefix,
         coalesce(s.subject, '') AS subject, coalesce(sum.summary, '') AS summary,
         coalesce(mgd.message_id_header, '') AS rfcMessageId, ${inInbox} AS inInbox,
         ${isInMailboxes(db, sentMailboxes)} AS inSent
  FROM messages m
  JOIN mailboxes mb ON mb.ROWID = m.mailbox
  LEFT JOIN addresses a ON a.ROWID = m.sender
  LEFT JOIN subjects s ON s.ROWID = m.subject
  LEFT JOIN summaries sum ON sum.ROWID = m.summary
  LEFT JOIN message_global_data mgd ON mgd.ROWID = m.global_message_id`;
}

let lastCatalog:
  | { readonly key: string; readonly catalog: ReadonlyArray<CatalogMailbox> }
  | undefined;

/**
 * Reads every mailbox of every mail account with the job Apple Mail uses it for. Working that out
 * takes much longer than reading the mailboxes, so it is only done again when those changed.
 */
export function readMailboxCatalog(db: DatabaseSync): ReadonlyArray<CatalogMailbox> {
  const mailboxes = sqlAll<{ readonly rowId: number; readonly url: string }>(
    db,
    `SELECT ROWID AS rowId, url FROM mailboxes WHERE url IS NOT NULL`,
  );
  const key = JSON.stringify(mailboxes);
  if (lastCatalog?.key !== key) lastCatalog = { key, catalog: buildMailboxCatalog(mailboxes) };
  return lastCatalog.catalog;
}

/**
 * The condition for messages outside trash, junk and drafts, by location and by Gmail label: Gmail
 * keeps a draft among all other mail and only labels it.
 */
export function isShownMail(db: DatabaseSync, mailboxes: ReadonlyArray<CatalogMailbox>): string {
  const idsOf = (shown: boolean): string =>
    mailboxes
      .filter(({ role }) => UNSYNCED_ROLES.has(role) !== shown)
      .map(({ rowId }) => rowId)
      .join(",");
  const labelled = hasTable(db, "labels")
    ? ` AND NOT EXISTS (SELECT 1 FROM labels l
          WHERE l.message_id = m.ROWID AND l.mailbox_id IN (${idsOf(false)}))`
    : "";
  return `m.deleted = 0 AND m.mailbox IN (${idsOf(true)})${labelled}`;
}

/** Finds the other inbox messages of the same conversations, however old they are. */
export function readRestOfConversations(
  db: DatabaseSync,
  rowIds: ReadonlyArray<number>,
  inInbox: string,
): Array<number> {
  return sqlAll<{ readonly rowId: number }>(
    db,
    `SELECT m.ROWID AS rowId FROM messages m
     WHERE m.conversation_id IN (
         SELECT conversation_id FROM messages
         WHERE conversation_id > 0 AND ROWID IN (SELECT value FROM json_each(?)))
       AND m.deleted = 0 AND ${inInbox}`,
    JSON.stringify(rowIds),
  ).map((row) => row.rowId);
}

/**
 * Reads the newest inbox messages of every account with the rest of their conversations, plus every
 * stored message Mail still keeps under its number, so it keeps following Apple Mail after newer
 * mail has pushed it out of the newest ones. Those in `awaited` have a new number by now and are
 * found by what they are. Newest first, in steps.
 */
export function* readMailEnvelopes(
  db: DatabaseSync,
  storedRows: ReadonlyArray<StoredMailIdentity>,
  awaited: ReadonlyArray<StoredMailIdentity>,
): Generator<void, Array<MailEnvelopeRecord>> {
  const mailboxes = readMailboxCatalog(db);
  const inboxes = mailboxes.filter(({ role }) => role === "inbox");
  const newestIds: Array<number> = [];
  for (const inbox of inboxes) {
    newestIds.push(...readNewestRowIds(db, [inbox], mailboxes, PER_ACCOUNT_LIMIT));
    yield;
  }
  const inInbox = isInMailboxes(db, inboxes);
  const restIds = yield* readInParts(newestIds, (part) =>
    readRestOfConversations(db, part, inInbox),
  );
  const newest = new Set([...newestIds, ...restIds]);
  const storedByRowId = new Map(storedRows.map((row) => [Number(row.external_id), row]));
  const awaitedKeys = awaited.map((row) => row.global_key);
  const awaitedRowIds = yield* readInParts(awaitedKeys, (part) =>
    readEnvelopesByMessageId(db, part).map((env) => env.rowId),
  );
  const rowIds = new Set([...newest, ...storedByRowId.keys(), ...awaitedRowIds]);
  const envelopes = yield* readInParts(
    [...rowIds].toSorted((a, b) => a - b),
    (part) => readShownEnvelopes(db, part),
  );
  envelopes.sort((a, b) => b.dateReceivedMs - a.dateReceivedMs);
  const tracked = yield* readInParts(envelopes, (part) =>
    part.filter((env) => {
      const stored = storedByRowId.get(env.rowId);
      return newest.has(env.rowId) || (stored !== undefined && isCompletedMessage(stored, env));
    }),
  );
  const found = new Set(tracked);
  for (const env of findAwaitedMessages(envelopes, tracked, awaited)) found.add(env);
  return envelopes.filter((env) => found.has(env));
}

/** Reads those of some messages that are outside trash, junk and drafts. */
export function readShownEnvelopes(
  db: DatabaseSync,
  rowIds: ReadonlyArray<number>,
): ReadonlyArray<MailEnvelopeRecord> {
  const mailboxes = readMailboxCatalog(db);
  const inboxes = mailboxes.filter(({ role }) => role === "inbox");
  return sqlAll<RawEnvelopeRow>(
    db,
    `${envelopeSelect(db, isInMailboxes(db, inboxes))}
     WHERE m.ROWID IN (SELECT value FROM json_each(?)) AND ${isShownMail(db, mailboxes)}`,
    JSON.stringify(rowIds),
  ).flatMap((row) => toEnvelopeRecord(row) ?? []);
}

/** Picks one copy, in the inbox if there is one, of every awaited message not tracked already. */
function findAwaitedMessages(
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
  tracked: ReadonlyArray<MailEnvelopeRecord>,
  awaited: ReadonlyArray<StoredMailIdentity>,
): ReadonlyArray<MailEnvelopeRecord> {
  if (awaited.length === 0) return [];
  const missing = new Set(awaited.map(identityOfStored));
  for (const env of tracked) missing.delete(identityOfCurrent(env));
  return envelopes
    .toSorted((a, b) => Number(b.inInbox) - Number(a.inInbox))
    .filter((env) => missing.delete(identityOfCurrent(env)));
}

/** The `+` has SQLite look the messages up, where it would go through all that are not deleted. */
function readEnvelopesWhere(
  db: DatabaseSync,
  condition: string,
  values: ReadonlyArray<number | string>,
): Array<MailEnvelopeRecord> {
  if (values.length === 0) return [];
  return sqlAll<RawEnvelopeRow>(
    db,
    `${envelopeSelect(db, "0")}
     WHERE +m.deleted = 0 AND ${condition}`,
    JSON.stringify(values),
  ).flatMap((row) => toEnvelopeRecord(row) ?? []);
}

/** Reads what Apple Mail has now under some numbers, whichever mailbox it is in. */
export function readEnvelopesByRowId(
  db: DatabaseSync,
  rowIds: ReadonlyArray<number>,
): Array<MailEnvelopeRecord> {
  return readEnvelopesWhere(db, `m.ROWID IN (SELECT value FROM json_each(?))`, rowIds);
}

/** Reads every copy Apple Mail has now of some messages, whichever mailbox it is in. */
export function readEnvelopesByMessageId(
  db: DatabaseSync,
  messageIds: ReadonlyArray<string>,
): Array<MailEnvelopeRecord> {
  return readEnvelopesWhere(
    db,
    `m.global_message_id IN (
       SELECT ROWID FROM message_global_data
       WHERE message_id_header IN (SELECT value FROM json_each(?)))`,
    messageIds,
  );
}

/** The number of the message Apple Mail added last, in whichever mailbox. */
export function readNewestRowId(db: DatabaseSync): number {
  return (
    sqlGet<{ readonly rowId: number | null }>(db, `SELECT max(ROWID) AS rowId FROM messages`)
      ?.rowId ?? 0
  );
}

/** Reads the newest messages of some mailboxes, by location or Gmail label. Newest first. */
export function readFolderEnvelopes(
  db: DatabaseSync,
  wanted: ReadonlyArray<CatalogMailbox>,
  mailboxes: ReadonlyArray<CatalogMailbox>,
  limit: number,
): Array<MailEnvelopeRecord> {
  return sqlAll<RawEnvelopeRow>(
    db,
    `${envelopeSelect(db, "0")}
     WHERE m.ROWID IN (SELECT value FROM json_each(?)) ORDER BY m.date_received DESC`,
    JSON.stringify(readNewestRowIds(db, wanted, mailboxes, limit)),
  ).flatMap((row) => toEnvelopeRecord(row) ?? []);
}

/**
 * Reads the conversation a message is in, outside trash, junk and drafts, and within its account
 * unless those of all accounts are asked for.
 */
export function readConversationEnvelopes(
  db: DatabaseSync,
  rowId: number,
  options: { readonly ofAllAccounts?: boolean } = {},
): Array<MailEnvelopeRecord> {
  const mailboxes = readMailboxCatalog(db);
  const home = sqlGet<{ readonly mailbox: number }>(
    db,
    `SELECT mailbox FROM messages WHERE ROWID = ?`,
    rowId,
  )?.mailbox;
  const accountId = mailboxes.find((mailbox) => mailbox.rowId === home)?.accountId;
  const wanted = mailboxes.filter(
    (mailbox) => options.ofAllAccounts === true || mailbox.accountId === accountId,
  );
  return sqlAll<RawEnvelopeRow>(
    db,
    `${envelopeSelect(db, "0")}
     WHERE (m.ROWID = ? OR m.conversation_id =
         (SELECT conversation_id FROM messages WHERE ROWID = ? AND conversation_id > 0))
       AND ${isShownMail(db, wanted)}
     ORDER BY m.date_received ASC`,
    rowId,
    rowId,
  ).flatMap((row) => toEnvelopeRecord(row) ?? []);
}

/** Reads the directory name Apple Mail uses for this index inside every mailbox. */
export function readMailStoreUuid(db: DatabaseSync): string {
  return (
    sqlGet<{ readonly value: string }>(db, `SELECT value FROM properties WHERE key = 'UUID'`)
      ?.value ?? "STORE"
  );
}
