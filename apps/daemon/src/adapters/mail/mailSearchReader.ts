import type { DatabaseSync } from "node:sqlite";

import { identityOfCurrent } from "../../store/mailIdentity.ts";
import { hasTable, sqlAll } from "../../store/queryRows.ts";
import {
  buildRangeCondition,
  readComparableAddress,
  type SearchedPeople,
  type SearchNarrowing,
} from "../../store/searchConditions.ts";
import { foldText, parseSearchTerms, type SearchTerm } from "../../store/searchText.ts";
import type { MailEnvelopeRecord } from "../mailReading.ts";
import {
  findEnvelopeIndex,
  isInMailboxes,
  isShownMail,
  readEnvelopesByRowId,
  readMailboxCatalog,
  subjectPrefixOf,
} from "./envelopeReader.ts";
import { isWantedFile, toFileParams } from "./mailFileSearch.ts";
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
  /** How many to find by subject, preview and people, and as many again by text. */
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

/** SQL that is true for a message `m` from the person a search is limited to. */
function buildSenderCondition(narrowing: SearchNarrowing): string {
  if (narrowing.mine !== undefined) {
    return `m.sender IN (
      SELECT ROWID FROM addresses WHERE lower(address) IN (SELECT value FROM json_each(:mine)))`;
  }
  if (readComparableAddress(narrowing) !== undefined) {
    return "m.sender IN (SELECT ROWID FROM addresses WHERE lower(address) = :address)";
  }
  const senderMatches = narrowing.sender.map(
    (_, index) => `m.sender IN (
      SELECT rowid FROM words_addresses WHERE words_addresses MATCH :sender${String(index)})`,
  );
  return senderMatches.length === 0 ? "TRUE" : `(${senderMatches.join(" OR ")})`;
}

/** Matches the name of the people a search is about, as whole words once it is known who they are. */
function toNameMatch({ name, addresses }: SearchedPeople): string {
  return parseSearchTerms(name)
    .map((term) => toWordMatch(toFoldedTerm({ ...term, isPhrase: addresses.length > 0 })))
    .join(" ");
}

/** SQL that is true for a message `m` between the owner and the people a search is about. */
function buildPeopleCondition(db: DatabaseSync, { people, mine }: SearchNarrowing): string {
  if (people === undefined) return "TRUE";
  const isNamed = `ROWID IN (
    SELECT rowid FROM words_addresses WHERE words_addresses MATCH :peopleName)`;
  const theirs = `(SELECT ROWID FROM addresses
    WHERE lower(address) IN (SELECT value FROM json_each(:people))
      ${people.name === "" ? "" : `OR ${isNamed}`})`;
  const isFromThem = mine === undefined ? `m.sender IN ${theirs}` : "FALSE";
  if (!hasTable(db, "recipients")) return isFromThem;
  return `(${isFromThem}
    OR m.ROWID IN (SELECT message FROM recipients WHERE address IN ${theirs}))`;
}

/** SQL that is true for a message `m` with a file, of the type asked for if any. */
function buildFileCondition(db: DatabaseSync, { hasFile, fileType }: SearchNarrowing): string {
  if (hasFile !== true) return "TRUE";
  if (!hasTable(db, "attachments")) return "FALSE";
  return `m.ROWID IN (SELECT message FROM attachments WHERE ${isWantedFile(fileType)})`;
}

/** SQL that is true for a message `m` from the time and with the people a search is limited to. */
function buildNarrowing(db: DatabaseSync, narrowing: SearchNarrowing | undefined): string {
  if (narrowing === undefined) return "TRUE";
  return [
    buildRangeCondition(RECEIVED_MS, narrowing.ranges),
    buildSenderCondition(narrowing),
    buildPeopleCondition(db, narrowing),
    buildFileCondition(db, narrowing),
  ].join(" AND ");
}

function listMailboxes(db: DatabaseSync, query: MailSearchQuery) {
  return readMailboxCatalog(db).filter(({ accountId }) => query.accountIds.includes(accountId));
}

/** SQL for the rows with a term, by where in mail it is. */
function listPlaces(index: number, fileType: string | undefined) {
  const rowsIn = (table: string): string =>
    `(SELECT rowid FROM ${table} WHERE ${table} MATCH :words${String(index)})`;
  return {
    subjects: rowsIn("words_subjects"),
    summaries: rowsIn("words_summaries"),
    addresses: rowsIn("words_addresses"),
    prefixes: `(SELECT text FROM prefixes
      WHERE instr(' ' || fold(text) || ' ', :start${String(index)}))`,
    files: `(SELECT message FROM attachments
      WHERE ${isWantedFile(fileType)} AND instr(' ' || fold(name) || ' ', :start${String(index)}))`,
  };
}

type MailPlace = keyof ReturnType<typeof listPlaces>;

/** A term by its number, with the places to look for it and the type of file its name may be of. */
interface SearchedTerm {
  readonly index: number;
  readonly places: ReadonlySet<string>;
  readonly fileType: string | undefined;
}

/**
 * Finds out where any mail has a term, which spares a look there at each message when none has. One
 * letter starts a word nearly everywhere, and to look for it takes longer than it spares.
 */
function findPlaces(
  db: DatabaseSync,
  start: string,
  { hasFile = false, fileType }: Pick<SearchNarrowing, "hasFile" | "fileType">,
): ReadonlySet<string> {
  const hasNames = hasFile && hasTable(db, "attachments");
  const places = Object.entries(listPlaces(0, fileType)).filter(
    ([place]) => hasNames || place !== "files",
  );
  if (start.length === 1) return new Set(places.map(([place]) => place));
  const isAnywhere = places.map(([place, rows]) => `EXISTS ${rows} AS ${place}`);
  const row = db.prepare(`SELECT ${isAnywhere.join(", ")}`).get({
    ...toTermParams([start]),
    ...(hasNames && toFileParams(fileType)),
  });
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
  { index, places, fileType }: SearchedTerm,
): string {
  const rows = listPlaces(index, fileType);
  const isToFoundPerson = `(m.ROWID IN (
      SELECT message FROM recipients WHERE address IN ${rows.addresses}) AND ${isSent})`;
  const isFound: Record<MailPlace, ReadonlyArray<string>> = {
    subjects: [`m.subject IN ${rows.subjects}`],
    summaries: [`m.summary IN ${rows.summaries}`],
    addresses: [
      `m.sender IN ${rows.addresses}`,
      ...(hasTable(db, "recipients") ? [isToFoundPerson] : []),
    ],
    prefixes: [`${subjectPrefixOf(db)} IN ${rows.prefixes}`],
    files: [`m.ROWID IN ${rows.files}`],
  };
  const conditions = Object.entries(isFound).flatMap(([place, sql]) =>
    places.has(place) ? sql : [],
  );
  return `(${conditions.join(" OR ")})`;
}

function toWordMatch(start: string): string {
  return start.endsWith(" ") ? `"${start}"` : `"${start}"*`;
}

function toTermParams(starts: ReadonlyArray<string>): Record<string, string> {
  const params = starts.flatMap((start, index) => [
    [`start${String(index)}`, ` ${start}`],
    [`words${String(index)}`, toWordMatch(start)],
  ]);
  return Object.fromEntries(params) as Record<string, string>;
}

/** SQL that is true for the messages `m` that have every term, with its parameters. */
interface TermMatch {
  readonly conditions: ReadonlyArray<string>;
  readonly params: Readonly<Record<string, string>>;
}

/** Matches every term in the subject, preview or people, or nothing when no mail has one of them. */
function matchOutsideText(
  db: DatabaseSync,
  query: MailSearchQuery,
  starts: ReadonlyArray<string>,
): TermMatch | undefined {
  const isTitleOnly = query.narrowing?.isTitleOnly === true;
  const terms: Array<SearchedTerm> = [];
  for (const [index, start] of starts.entries()) {
    const found = findPlaces(db, start, query.narrowing ?? {});
    const places = isTitleOnly ? found.intersection(TITLE_PLACES) : found;
    if (places.size === 0) return undefined;
    terms.push({ index, places, fileType: query.narrowing?.fileType });
  }
  const sentMailboxes = listMailboxes(db, query).filter(({ role }) => role === "sent");
  const ownIds = sqlAll<{ readonly id: number }>(
    db,
    `SELECT ROWID AS id FROM addresses
     WHERE lower(address) IN (SELECT value FROM json_each(?))`,
    JSON.stringify([...query.ownAddresses]),
  ).map(({ id }) => id);
  const isSent = `(${isInMailboxes(db, sentMailboxes)} OR m.sender IN (${ownIds.join(",")}))`;
  return {
    conditions: terms.map((term) => hasTerm(db, isSent, term)),
    params: toTermParams(starts),
  };
}

/**
 * Matches every term in the text of one message, which the word index keeps together with its
 * subject and people. It only counts for the message it was read from, because Apple Mail gives its
 * number to another one when it rebuilds its index.
 */
function matchInText(starts: ReadonlyArray<string>): TermMatch {
  const words = starts.map((start) =>
    start.length < MIN_TEXT_PREFIX_LENGTH ? `"${start}"` : toWordMatch(start),
  );
  return {
    conditions: [
      `m.ROWID IN (SELECT rowid FROM words_texts WHERE words_texts MATCH :inText)`,
      `EXISTS (SELECT 1 FROM known_texts WHERE id = m.ROWID
         AND global_id IS m.global_message_id AND received_at IS m.date_received)`,
    ],
    params: { inText: words.join(" ") },
  };
}

function isInAnyText(db: DatabaseSync, { params }: TermMatch): boolean {
  const anyText = db.prepare(`SELECT 1 FROM words_texts WHERE words_texts MATCH :inText LIMIT 1`);
  return anyText.get(params) !== undefined;
}

/** Finds the numbers of the matching messages, newest first, as they are needed. */
function* findMatchingRowIds(
  db: DatabaseSync,
  query: MailSearchQuery,
  match: TermMatch,
): Generator<number> {
  const { sender = [], mine, people, fileType } = query.narrowing ?? {};
  const address = readComparableAddress(query.narrowing);
  const senderWords = sender.map((term, index) => [
    `sender${String(index)}`,
    toWordMatch(toFoldedTerm(term)),
  ]);
  const senderParams = address === undefined ? senderWords : [["address", address]];
  const conditions = [
    ...match.conditions,
    buildNarrowing(db, query.narrowing),
    isShownMail(db, listMailboxes(db, query)),
  ];
  const statement = db.prepare(
    `SELECT m.ROWID AS rowId FROM messages m
     WHERE ${conditions.join(" AND ")}
     ORDER BY m.date_received DESC`,
  );
  statement.setAllowUnknownNamedParameters(true);
  const rows = statement.iterate({
    ...match.params,
    ...Object.fromEntries(senderParams),
    ...toFileParams(fileType),
    ...(mine !== undefined && { mine: JSON.stringify([...mine]) }),
    ...(people !== undefined && {
      people: JSON.stringify(people.addresses),
      peopleName: toNameMatch(people),
    }),
  });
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

/** Adds the newest matching messages that are not there yet, up to the limit. */
function addMatches(
  db: DatabaseSync,
  query: MailSearchQuery,
  match: TermMatch,
  found: Array<MailEnvelopeRecord>,
): void {
  const enough = found.length + query.limit;
  const isFound = (env: MailEnvelopeRecord): boolean =>
    found.some(
      (other) =>
        other.rowId === env.rowId ||
        areCopies(other, env) ||
        (query.isOnePerConversation === true &&
          other.accountId === env.accountId &&
          other.conversationId === env.conversationId),
    );
  for (const rowIds of inBatches(findMatchingRowIds(db, query, match))) {
    const batch = readEnvelopesByRowId(db, rowIds)
      .filter((env) => !query.isLeftOut(env))
      .sort((a, b) => b.dateReceivedMs - a.dateReceivedMs);
    for (const env of batch) {
      if (found.length < enough && !isFound(env)) found.push(env);
    }
    if (found.length >= enough || query.isSuperseded()) break;
  }
}

/**
 * Finds archived, sent, filed and older mail by subject, sender or preview, and sent mail also by
 * who it went to, newest first. Mail found by its text comes after that with a limit of its own, so
 * that it never keeps the others from being found.
 */
export function searchAppleMail(query: MailSearchQuery): Array<MailEnvelopeRecord> {
  const index = findEnvelopeIndex();
  if (index === undefined) return [];
  const starts = [...new Set(query.terms.map(toFoldedTerm))].slice(0, MAX_TERMS);
  const search = (db: DatabaseSync): Array<MailEnvelopeRecord> => {
    const found: Array<MailEnvelopeRecord> = [];
    const outsideText = matchOutsideText(db, query, starts);
    if (outsideText !== undefined) addMatches(db, query, outsideText, found);
    const isInTextToo = starts.length > 0 && query.narrowing?.isTitleOnly !== true;
    if (!isInTextToo || query.isSuperseded()) return found;
    const inText = matchInText(starts);
    const isNowhere = outsideText === undefined && !isInAnyText(db, inText);
    if (!isNowhere) addMatches(db, query, inText, found);
    return found;
  };
  return withMailWordIndex(index.indexPath, search, query.startedAt);
}
