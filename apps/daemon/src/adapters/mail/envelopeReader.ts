// @effect-diagnostics nodeBuiltinImport:off
import { DatabaseSync } from "node:sqlite";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import {
  identityOfCurrent,
  identityOfStored,
  isCompletedMessage,
  type StoredMailIdentity,
} from "./mailIdentity.ts";
import { decodeUrlSegment, isInboxPath } from "./mailPaths.ts";
import { decodeMimeHeaderWord } from "./mailSyncHelpers.ts";

export { decodeUrlSegment, findEnvelopeIndex, resolveEmlxPath } from "./mailPaths.ts";

/** One envelope metadata row projected read-only from Apple Mail's `Envelope Index`. */
export interface MailEnvelopeRecord {
  readonly rowId: number;
  readonly rfcMessageId: string;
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
}

const PURGED_MAILBOX_PATTERN =
  /(?:^|\/)(?:\[gmail\]\/)?(?:trash|deleted messages|deleted items|bin|junk|spam|bulk|junk email|drafts?)(?:\.mbox)?$/i;
const PER_ACCOUNT_LIMIT = 400;

/** Opens Apple Mail's index read-only for the duration of `read`. */
export function withEnvelopeIndex<T>(indexPath: string, read: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(indexPath, { readOnly: true, timeout: 2000 });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

export function hasTable(db: DatabaseSync, name: string): boolean {
  return (
    sqlGet(db, `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, name) !== undefined
  );
}

function toEnvelopeRecord(row: RawEnvelopeRow): MailEnvelopeRecord | undefined {
  const accountSegment = /^[a-z0-9+.-]+:\/\/([^/]+)\//i.exec(row.mailboxUrl)?.[1];
  if (accountSegment === undefined) return undefined;
  const account = decodeUrlSegment(accountSegment);
  const rawDateMs = row.dateReceived > 1e11 ? row.dateReceived : row.dateReceived * 1000;
  const isPlausibleDate = rawDateMs >= 0 && rawDateMs <= 4_102_444_800_000;
  return {
    rowId: row.rowId,
    rfcMessageId: row.rfcMessageId || `<global-${String(row.globalId)}@airdust.local>`,
    conversationId: String(row.convId),
    accountId: account.includes("@") ? `mail:${account.toLowerCase()}` : `mail:uuid:${account}`,
    mailboxUrl: row.mailboxUrl,
    senderName: decodeMimeHeaderWord(row.senderName),
    senderEmail: row.senderEmail,
    subject: decodeMimeHeaderWord(`${row.subjectPrefix}${row.subject}`),
    summary: row.summary.trim(),
    dateReceivedMs: isPlausibleDate ? rawDateMs : 0,
    read: row.read === 1,
    flagged: row.flagged === 1,
    inInbox: row.inInbox === 1,
  };
}

function envelopeSelect(db: DatabaseSync, inInbox: string): string {
  const hasPrefix =
    sqlGet(db, `SELECT 1 FROM pragma_table_info('messages') WHERE name = 'subject_prefix'`) !==
    undefined;
  return `
  SELECT m.ROWID AS rowId, m.global_message_id AS globalId, m.conversation_id AS convId,
         m.date_received AS dateReceived, m.read, m.flagged, mb.url AS mailboxUrl,
         coalesce(a.address, '') AS senderEmail,
         coalesce(nullif(trim(a.comment), ''), nullif(trim(a.address), ''), 'Unknown') AS senderName,
         ${hasPrefix ? "coalesce(m.subject_prefix, '')" : "''"} AS subjectPrefix,
         coalesce(s.subject, '') AS subject, coalesce(sum.summary, '') AS summary,
         coalesce(mgd.message_id_header, '') AS rfcMessageId, ${inInbox} AS inInbox
  FROM messages m
  JOIN mailboxes mb ON mb.ROWID = m.mailbox
  LEFT JOIN addresses a ON a.ROWID = m.sender
  LEFT JOIN subjects s ON s.ROWID = m.subject
  LEFT JOIN summaries sum ON sum.ROWID = m.summary
  LEFT JOIN message_global_data mgd ON mgd.ROWID = m.global_message_id`;
}

interface SyncedMailboxes {
  readonly keptIds: ReadonlyArray<number>;
  readonly inboxIdsByAccount: ReadonlyMap<string, ReadonlyArray<number>>;
}

function readSyncedMailboxes(db: DatabaseSync): SyncedMailboxes {
  const keptIds: Array<number> = [];
  const inboxIdsByAccount = new Map<string, Array<number>>();
  for (const mailbox of sqlAll<{ readonly id: number; readonly url: string }>(
    db,
    `SELECT ROWID AS id, url FROM mailboxes WHERE url IS NOT NULL AND url NOT LIKE 'local:%'`,
  )) {
    const match = /^[a-z0-9+.-]+:\/\/([^/]+)\/(.+)$/i.exec(mailbox.url);
    if (match?.[1] === undefined || match[2] === undefined) continue;
    const path = decodeUrlSegment(match[2]);
    if (PURGED_MAILBOX_PATTERN.test(path)) continue;
    keptIds.push(mailbox.id);
    if (!isInboxPath(path)) continue;
    const inboxIds = inboxIdsByAccount.get(match[1]) ?? [];
    inboxIds.push(mailbox.id);
    inboxIdsByAccount.set(match[1], inboxIds);
  }
  return { keptIds, inboxIdsByAccount };
}

function readNewestInboxRowIds(
  db: DatabaseSync,
  inboxIds: ReadonlyArray<number>,
  hasLabels: boolean,
): Array<number> {
  const mailboxes = inboxIds.join(",");
  const labelled = `
    UNION
    SELECT m.ROWID AS rowId, m.date_received AS receivedAt
    FROM labels l JOIN messages m ON m.ROWID = l.message_id
    WHERE m.deleted = 0 AND l.mailbox_id IN (${mailboxes})`;
  return sqlAll<{ readonly rowId: number }>(
    db,
    `SELECT ROWID AS rowId, date_received AS receivedAt FROM messages
     WHERE deleted = 0 AND mailbox IN (${mailboxes}) ${hasLabels ? labelled : ""}
     ORDER BY receivedAt DESC LIMIT ?`,
    PER_ACCOUNT_LIMIT,
  ).map((row) => row.rowId);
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
  const { keptIds, inboxIdsByAccount } = readSyncedMailboxes(db);
  const hasLabels = hasTable(db, "labels");
  const newestIds = [...inboxIdsByAccount.values()].flatMap((inboxIds) =>
    readNewestInboxRowIds(db, inboxIds, hasLabels),
  );
  const allInboxIds = [...inboxIdsByAccount.values()].flat().join(",");
  const labelled = hasLabels
    ? ` OR EXISTS (SELECT 1 FROM labels l
          WHERE l.message_id = m.ROWID AND l.mailbox_id IN (${allInboxIds}))`
    : "";
  const inInbox = `(m.mailbox IN (${allInboxIds})${labelled})`;
  const newest = new Set([...newestIds, ...readRestOfConversations(db, newestIds, inInbox)]);
  const storedByRowId = new Map(storedRows.map((row) => [Number(row.external_id), row]));
  const awaitedRowIds = readEnvelopesByMessageId(
    db,
    awaited.map((row) => row.global_key),
  ).map((env) => env.rowId);
  const envelopes = sqlAll<RawEnvelopeRow>(
    db,
    `${envelopeSelect(db, inInbox)}
     WHERE m.ROWID IN (SELECT value FROM json_each(?))
       AND m.deleted = 0 AND m.mailbox IN (${keptIds.join(",")})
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

/** Reads the directory name Apple Mail uses for this index inside every mailbox. */
export function readMailStoreUuid(db: DatabaseSync): string {
  return (
    sqlGet<{ readonly value: string }>(db, `SELECT value FROM properties WHERE key = 'UUID'`)
      ?.value ?? "STORE"
  );
}
