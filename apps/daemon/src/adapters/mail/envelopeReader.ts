// @effect-diagnostics nodeBuiltinImport:off
import type { DatabaseSync } from "node:sqlite";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { buildMailboxCatalog, type CatalogMailbox, parseMailboxUrl } from "./mailboxCatalog.ts";
import {
  identityOfCurrent,
  identityOfStored,
  isCompletedMessage,
  type StoredMailIdentity,
} from "./mailIdentity.ts";
import { decodeMimeHeaderWord, nameSender } from "./mailSyncHelpers.ts";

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

export function hasTable(db: DatabaseSync, name: string): boolean {
  return sqlGet(db, `SELECT 1 FROM pragma_table_info(?)`, name) !== undefined;
}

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

/** The "Re: " or "Fwd: " that Apple Mail keeps apart from the subject, for a message `m`. */
export function subjectPrefixOf(db: DatabaseSync): string {
  const hasPrefix =
    sqlGet(db, `SELECT 1 FROM pragma_table_info('messages') WHERE name = 'subject_prefix'`) !==
    undefined;
  return hasPrefix ? "coalesce(m.subject_prefix, '')" : "''";
}

function envelopeSelect(db: DatabaseSync, inInbox: string): string {
  const sentMailboxes = readMailboxCatalog(db).filter(({ role }) => role === "sent");
  return `
  SELECT m.ROWID AS rowId, m.global_message_id AS globalId, m.conversation_id AS convId,
         m.date_received AS dateReceived, m.read, m.flagged, mb.url AS mailboxUrl,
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

/** Takes the newest of each mailbox first, which its index has in order. */
function readNewestRowIds(
  db: DatabaseSync,
  mailboxIds: ReadonlyArray<number>,
  limit: number,
): Array<number> {
  const mailboxes = mailboxIds.join(",");
  const labelled = `
    UNION
    SELECT m.ROWID AS rowId, m.date_received AS receivedAt
    FROM labels l JOIN messages m ON m.ROWID = l.message_id
    WHERE m.deleted = 0 AND l.mailbox_id IN (${mailboxes})`;
  return sqlAll<{ readonly rowId: number }>(
    db,
    `SELECT m.ROWID AS rowId, m.date_received AS receivedAt
     FROM mailboxes mb JOIN messages m ON m.ROWID IN (
       SELECT ROWID FROM messages WHERE mailbox = mb.ROWID AND deleted = 0
       ORDER BY date_received DESC LIMIT ?1)
     WHERE mb.ROWID IN (${mailboxes}) ${hasTable(db, "labels") ? labelled : ""}
     ORDER BY receivedAt DESC LIMIT ?1`,
    limit,
  ).map((row) => row.rowId);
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
function readRestOfConversations(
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
 * found by what they are. Newest first.
 */
export function readMailEnvelopes(
  db: DatabaseSync,
  storedRows: ReadonlyArray<StoredMailIdentity>,
  awaited: ReadonlyArray<StoredMailIdentity>,
): Array<MailEnvelopeRecord> {
  const mailboxes = readMailboxCatalog(db);
  const inboxes = mailboxes.filter(({ role }) => role === "inbox");
  const newestIds = inboxes.flatMap((inbox) =>
    readNewestRowIds(db, [inbox.rowId], PER_ACCOUNT_LIMIT),
  );
  const inInbox = isInMailboxes(db, inboxes);
  const newest = new Set([...newestIds, ...readRestOfConversations(db, newestIds, inInbox)]);
  const storedByRowId = new Map(storedRows.map((row) => [Number(row.external_id), row]));
  const awaitedRowIds = readEnvelopesByMessageId(
    db,
    awaited.map((row) => row.global_key),
  ).map((env) => env.rowId);
  const envelopes = sqlAll<RawEnvelopeRow>(
    db,
    `${envelopeSelect(db, inInbox)}
     WHERE m.ROWID IN (SELECT value FROM json_each(?)) AND ${isShownMail(db, mailboxes)}
     ORDER BY m.date_received DESC`,
    JSON.stringify([...newest, ...storedByRowId.keys(), ...awaitedRowIds]),
  ).flatMap((row) => toEnvelopeRecord(row) ?? []);
  const tracked = envelopes.filter((env) => {
    const stored = storedByRowId.get(env.rowId);
    return newest.has(env.rowId) || (stored !== undefined && isCompletedMessage(stored, env));
  });
  const found = new Set(tracked);
  for (const env of findAwaitedMessages(envelopes, tracked, awaited)) found.add(env);
  return envelopes.filter((env) => found.has(env));
}

/** Picks one copy, in the inbox if there is one, of every awaited message not tracked already. */
function findAwaitedMessages(
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
  tracked: ReadonlyArray<MailEnvelopeRecord>,
  awaited: ReadonlyArray<StoredMailIdentity>,
): ReadonlyArray<MailEnvelopeRecord> {
  const missing = new Set(awaited.map(identityOfStored));
  for (const env of tracked) missing.delete(identityOfCurrent(env));
  return envelopes
    .toSorted((a, b) => Number(b.inInbox) - Number(a.inInbox))
    .filter((env) => missing.delete(identityOfCurrent(env)));
}

/** The highest number the index has given a message, or nothing when it does not keep that. */
export function readHighestRowId(db: DatabaseSync): number | undefined {
  if (!hasTable(db, "sqlite_sequence")) return undefined;
  return sqlGet<{ readonly seq: number }>(
    db,
    `SELECT seq FROM sqlite_sequence WHERE name = 'messages'`,
  )?.seq;
}

function readEnvelopesWhere(
  db: DatabaseSync,
  condition: string,
  values: ReadonlyArray<number | string>,
): Array<MailEnvelopeRecord> {
  return sqlAll<RawEnvelopeRow>(
    db,
    `${envelopeSelect(db, "0")}
     WHERE m.deleted = 0 AND ${condition}`,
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
  mailboxIds: ReadonlyArray<number>,
  limit: number,
): Array<MailEnvelopeRecord> {
  return sqlAll<RawEnvelopeRow>(
    db,
    `${envelopeSelect(db, "0")}
     WHERE m.ROWID IN (SELECT value FROM json_each(?)) ORDER BY m.date_received DESC`,
    JSON.stringify(readNewestRowIds(db, mailboxIds, limit)),
  ).flatMap((row) => toEnvelopeRecord(row) ?? []);
}

/** Reads the conversation a message is in, within its account and outside trash, junk and drafts. */
export function readConversationEnvelopes(
  db: DatabaseSync,
  rowId: number,
): Array<MailEnvelopeRecord> {
  const mailboxes = readMailboxCatalog(db);
  const home = sqlGet<{ readonly mailbox: number }>(
    db,
    `SELECT mailbox FROM messages WHERE ROWID = ?`,
    rowId,
  )?.mailbox;
  const accountId = mailboxes.find((mailbox) => mailbox.rowId === home)?.accountId;
  const ofAccount = mailboxes.filter((mailbox) => mailbox.accountId === accountId);
  return sqlAll<RawEnvelopeRow>(
    db,
    `${envelopeSelect(db, "0")}
     WHERE (m.ROWID = ? OR m.conversation_id =
         (SELECT conversation_id FROM messages WHERE ROWID = ? AND conversation_id > 0))
       AND ${isShownMail(db, ofAccount)}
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
