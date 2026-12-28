import type { DatabaseSync } from "node:sqlite";

import { hasTable, sqlAll } from "../../store/queryRows.ts";
import { buildRangeCondition, type SearchNarrowing } from "../../store/SearchItemQuery.ts";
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
/** Too many texts have a word that starts with fewer letters, which makes typing slow. */
const MIN_TEXT_PREFIX_LENGTH = 4;
const TITLE_PLACES: ReadonlySet<string> = new Set(["subjects", "prefixes"]);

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
  const senderMatches = (narrowing?.sender ?? []).map(
    (_, index) => `m.sender IN (
      SELECT rowid FROM words_addresses WHERE words_addresses MATCH :sender${String(index)})`,
  );
  const isFromSender = senderMatches.length === 0 ? [] : [`(${senderMatches.join(" OR ")})`];
  return [buildRangeCondition(RECEIVED_MS, narrowing?.ranges), ...isFromSender].join(" AND ");
}

/** SQL for the rows with a term, by where in mail it is. */
function listPlaces(index: number) {
  const rowsIn = (table: string, match: string): string =>
    `(SELECT rowid FROM ${table} WHERE ${table} MATCH :${match}${String(index)})`;
  return {
    subjects: rowsIn("words_subjects", "words"),
    summaries: rowsIn("words_summaries", "words"),
    addresses: rowsIn("words_addresses", "words"),
    texts: rowsIn("words_texts", "text"),
    prefixes: `(SELECT text FROM prefixes
      WHERE instr(' ' || fold(text) || ' ', :start${String(index)}))`,
  };
}

type MailPlace = keyof ReturnType<typeof listPlaces>;

/** Finds out where any mail has a term, which spares a look there at each message when none has. */
function findPlaces(db: DatabaseSync, start: string): ReadonlySet<string> {
  const isAnywhere = Object.entries(listPlaces(0)).map(
    ([place, rows]) => `EXISTS ${rows} AS ${place}`,
  );
  const row = db.prepare(`SELECT ${isAnywhere.join(", ")}`).get(toTermParams([start]));
  return new Set(Object.entries(row ?? {}).flatMap(([place, isThere]) => (isThere ? place : [])));
}

/**
 * SQL for whether a term starts a word in a message `m`, in one of some places. An address also
 * counts for the people a message went to when I sent it. Sent mail lies in a Sent mailbox, or it
 * is from one of my own addresses and was filed since.
 */
function hasTerm(
  db: DatabaseSync,
  isSent: string,
  { index, places }: { readonly index: number; readonly places: ReadonlySet<string> },
): string {
  const rows = listPlaces(index);
  const isToFoundPerson = `(m.ROWID IN (
      SELECT message FROM recipients WHERE address IN ${rows.addresses}) AND ${isSent})`;
  const isFound: Record<MailPlace, ReadonlyArray<string>> = {
    subjects: [`m.subject IN ${rows.subjects}`],
    summaries: [`m.summary IN ${rows.summaries}`],
    addresses: [
      `m.sender IN ${rows.addresses}`,
      ...(hasTable(db, "recipients") ? [isToFoundPerson] : []),
    ],
    texts: [`m.ROWID IN ${rows.texts}`],
    prefixes: [`${subjectPrefixOf(db)} IN ${rows.prefixes}`],
  };
  const conditions = Object.entries(isFound).flatMap(([place, sql]) =>
    places.has(place) ? sql : [],
  );
  return `(${conditions.join(" OR ")})`;
}

function toWordMatch(start: string): string {
  return start.endsWith(" ") ? `"${start}"` : `"${start}"*`;
}

/** Matches a short term in the text of mail only as a whole word. */
function toTextMatch(start: string): string {
  return start.length < MIN_TEXT_PREFIX_LENGTH ? `"${start}"` : toWordMatch(start);
}

function toTermParams(starts: ReadonlyArray<string>): Record<string, string> {
  const params = starts.flatMap((start, index) => [
    [`start${String(index)}`, ` ${start}`],
    [`words${String(index)}`, toWordMatch(start)],
    [`text${String(index)}`, toTextMatch(start)],
  ]);
  return Object.fromEntries(params) as Record<string, string>;
}

/** Finds the numbers of the messages that contain every term, newest first, as they are needed. */
function* findMatchingRowIds(db: DatabaseSync, query: MailSearchQuery): Generator<number> {
  const starts = [...new Set(query.terms.map(toFoldedTerm))].slice(0, MAX_TERMS);
  const isTitleOnly = query.narrowing?.isTitleOnly === true;
  const terms: Array<{ readonly index: number; readonly places: ReadonlySet<string> }> = [];
  for (const [index, start] of starts.entries()) {
    const found = findPlaces(db, start);
    const places = isTitleOnly ? found.intersection(TITLE_PLACES) : found;
    if (places.size === 0) return;
    terms.push({ index, places });
  }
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
  const senders = (query.narrowing?.sender ?? []).map(toFoldedTerm);
  const senderParams = senders.map((start, index) => [
    `sender${String(index)}`,
    toWordMatch(start),
  ]);
  const conditions = [
    ...terms.map((term) => hasTerm(db, isSent, term)),
    buildNarrowing(query.narrowing),
    isShownMail(db, mailboxes),
  ];
  const statement = db.prepare(
    `SELECT m.ROWID AS rowId FROM messages m
     WHERE ${conditions.join(" AND ")}
     ORDER BY m.date_received DESC`,
  );
  statement.setAllowUnknownNamedParameters(true);
  const rows = statement.iterate({ ...toTermParams(starts), ...Object.fromEntries(senderParams) });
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
 * Finds archived, sent, filed and older mail by subject, sender, preview or text, and sent mail
 * also by who it went to. Newest first.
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
