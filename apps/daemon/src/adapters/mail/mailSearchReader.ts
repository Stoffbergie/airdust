import type { DatabaseSync } from "node:sqlite";

import { hasTable, sqlAll } from "../../store/queryRows.ts";
import {
  buildRangeCondition,
  readComparableAddress,
  type SearchNarrowing,
} from "../../store/SearchItemQuery.ts";
import { foldText, type SearchTerm } from "../../store/searchText.ts";
import {
  findEnvelopeIndex,
  isInMailboxes,
  isShownMail,
  type MailEnvelopeRecord,
  readEnvelopesByRowId,
  readMailboxCatalog,
  subjectPrefixOf,
} from "./envelopeReader.ts";
import { identityOfCurrent } from "./mailIdentity.ts";
import { withMailWordIndex } from "./mailWordIndex.ts";

const BATCH_SIZE = 200;
const MAX_TERMS = 30;

/** Search over the mail Apple Mail keeps, leaving out what the caller already has or hides. */
export interface MailSearchQuery {
  readonly terms: ReadonlyArray<SearchTerm>;
  readonly accountIds: ReadonlyArray<string>;
  readonly ownAddresses: ReadonlySet<string>;
  readonly narrowing?: SearchNarrowing | undefined;
  readonly isLeftOut: (env: MailEnvelopeRecord) => boolean;
  readonly isSuperseded: () => boolean;
  readonly limit: number;
  /** Whether only the newest message of each conversation counts. */
  readonly isOnePerConversation?: boolean | undefined;
  /** Since when a comparison with the words in Apple Mail is new enough. */
  readonly startedAt?: number | undefined;
}

/** Whether two messages are one mail that lies in two folders of the same account. */
function areCopies(a: MailEnvelopeRecord, b: MailEnvelopeRecord): boolean {
  return (
    a.dateReceivedMs === b.dateReceivedMs &&
    a.mailboxUrl !== b.mailboxUrl &&
    a.subject === b.subject &&
    identityOfCurrent(a) === identityOfCurrent(b)
  );
}

/** Folds a term so that it is found where a word starts. A quoted one also ends with a word. */
function toFoldedTerm({ text, isPhrase }: SearchTerm): string {
  return isPhrase ? `${foldText(text)} ` : foldText(text);
}

const RECEIVED_MS = `iif(m.date_received > 1e11, m.date_received, m.date_received * 1000)`;

/** SQL that is true for a message `m` from the time and the person a search is limited to. */
function buildNarrowing(narrowing: SearchNarrowing | undefined): string {
  const senderMatches =
    readComparableAddress(narrowing) === undefined
      ? (narrowing?.sender ?? []).map(
          (_, index) => `m.sender IN (
      SELECT rowid FROM words_addresses WHERE words_addresses MATCH :sender${String(index)})`,
        )
      : ["m.sender IN (SELECT ROWID FROM addresses WHERE lower(address) = :address)"];
  const isFromSender = senderMatches.length === 0 ? [] : [`(${senderMatches.join(" OR ")})`];
  return [buildRangeCondition(RECEIVED_MS, narrowing?.ranges), ...isFromSender].join(" AND ");
}

/** SQL for whether a term starts a word in the subject of a message `m`. */
function hasTermInSubject(db: DatabaseSync, index: number): string {
  return `(m.subject IN (
      SELECT rowid FROM words_subjects WHERE words_subjects MATCH :words${String(index)})
    OR ${subjectPrefixOf(db)} IN (
      SELECT text FROM prefixes WHERE instr(' ' || fold(text) || ' ', :start${String(index)})))`;
}

/**
 * SQL for whether a term starts a word in a message `m`: in its subject, preview or sender, or in
 * the people it went to when I sent it. Sent mail lies in a Sent mailbox, or it is from one of my
 * own addresses and was filed since.
 */
function hasTerm(db: DatabaseSync, isSent: string, index: number): string {
  const found = (table: string): string =>
    `(SELECT rowid FROM words_${table} WHERE words_${table} MATCH :words${String(index)})`;
  const isToFoundPerson = `OR (m.ROWID IN (
      SELECT message FROM recipients WHERE address IN ${found("addresses")}) AND ${isSent})`;
  return `(m.subject IN ${found("subjects")}
    OR m.summary IN ${found("summaries")}
    OR m.sender IN ${found("addresses")}
    OR ${subjectPrefixOf(db)} IN (
      SELECT text FROM prefixes WHERE instr(' ' || fold(text) || ' ', :start${String(index)}))
    ${hasTable(db, "recipients") ? isToFoundPerson : ""})`;
}

function toWordMatch(start: string): string {
  return start.endsWith(" ") ? `"${start}"` : `"${start}"*`;
}

/** SQL for whether any mail can have a term. */
function occursAnywhere(index: number): string {
  const inWords = ["subjects", "summaries", "addresses"].map(
    (table) =>
      `EXISTS (SELECT 1 FROM words_${table} WHERE words_${table} MATCH :words${String(index)})`,
  );
  const inPrefixes = `EXISTS (
    SELECT 1 FROM prefixes WHERE instr(' ' || fold(text) || ' ', :start${String(index)}))`;
  return `(${[...inWords, inPrefixes].join(" OR ")})`;
}

function toTermParams(starts: ReadonlyArray<string>): Array<[string, string]> {
  return starts.flatMap((start, index) => [
    [`start${String(index)}`, ` ${start}`],
    [`words${String(index)}`, toWordMatch(start)],
  ]);
}

/** Whether every term is somewhere in the mail, which spares a look at each message when not. */
function canAllOccur(db: DatabaseSync, starts: ReadonlyArray<string>): boolean {
  if (starts.length === 0) return true;
  const occurs = starts.map((_, index) => occursAnywhere(index)).join(" AND ");
  const params = Object.fromEntries(toTermParams(starts));
  return db.prepare(`SELECT 1 WHERE ${occurs}`).get(params) !== undefined;
}

/** Finds the numbers of the messages that contain every term, newest first, as they are needed. */
function* findMatchingRowIds(db: DatabaseSync, query: MailSearchQuery): Generator<number> {
  const starts = [...new Set(query.terms.map(toFoldedTerm))].slice(0, MAX_TERMS);
  if (!canAllOccur(db, starts)) return;
  const mailboxes = readMailboxCatalog(db).filter(({ accountId }) =>
    query.accountIds.includes(accountId),
  );
  const sentMailboxes = mailboxes.filter(({ role }) => role === "sent");
  const ownIds = sqlAll<{ readonly id: number }>(
    db,
    `SELECT ROWID AS id FROM addresses
     WHERE lower(address) IN (SELECT value FROM json_each(?))`,
    JSON.stringify([...query.ownAddresses]),
  ).map(({ id }) => id);
  const isSent = `(${isInMailboxes(db, sentMailboxes)} OR m.sender IN (${ownIds.join(",")}))`;
  const { sender = [] } = query.narrowing ?? {};
  const address = readComparableAddress(query.narrowing);
  const senderParams = sender.map((term, index) => [
    `sender${String(index)}`,
    toWordMatch(toFoldedTerm(term)),
  ]);
  const params = [
    ...toTermParams(starts),
    ...(address === undefined ? senderParams : [["address", address]]),
  ];
  const isTitleOnly = query.narrowing?.isTitleOnly === true;
  const conditions = [
    ...starts.map((_, index) =>
      isTitleOnly ? hasTermInSubject(db, index) : hasTerm(db, isSent, index),
    ),
    buildNarrowing(query.narrowing),
    isShownMail(db, mailboxes),
  ];
  const rows = db
    .prepare(
      `SELECT m.ROWID AS rowId FROM messages m
       WHERE ${conditions.join(" AND ")}
       ORDER BY m.date_received DESC`,
    )
    .iterate(Object.fromEntries(params));
  for (const row of rows) yield Number(row["rowId"]);
}

/** Splits numbers into batches without asking for more of them than the batch in use. */
function* inBatches(rowIds: Iterable<number>): Generator<Array<number>> {
  let batch: Array<number> = [];
  for (const rowId of rowIds) {
    batch.push(rowId);
    if (batch.length < BATCH_SIZE) continue;
    yield batch;
    batch = [];
  }
  if (batch.length > 0) yield batch;
}

/**
 * Finds archived, sent, filed and older mail by subject, sender or preview, and sent mail also by
 * who it went to. Newest first.
 */
export function searchAppleMail(query: MailSearchQuery): Array<MailEnvelopeRecord> {
  const found = findEnvelopeIndex();
  if (found === undefined) return [];
  const search = (db: DatabaseSync): Array<MailEnvelopeRecord> => {
    const matches: Array<MailEnvelopeRecord> = [];
    for (const rowIds of inBatches(findMatchingRowIds(db, query))) {
      const batch = readEnvelopesByRowId(db, rowIds)
        .filter((env) => !query.isLeftOut(env))
        .sort((a, b) => b.dateReceivedMs - a.dateReceivedMs);
      for (const env of batch) {
        const isFound = matches.some(
          (match) =>
            areCopies(match, env) ||
            (query.isOnePerConversation === true &&
              match.accountId === env.accountId &&
              match.conversationId === env.conversationId),
        );
        if (!isFound) matches.push(env);
      }
      if (matches.length >= query.limit || query.isSuperseded()) break;
    }
    return matches.slice(0, query.limit);
  };
  return withMailWordIndex(found.indexPath, search, query.startedAt);
}
