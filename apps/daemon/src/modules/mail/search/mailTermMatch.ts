import type { DatabaseSync } from "node:sqlite";

import { hasTable, sqlAll } from "../../../store/queryRows.ts";
import type { MailEnvelopeRecord } from "../../mailReading.ts";
import type { SearchNarrowing } from "../../search/searchConditions.ts";
import type { SearchTerm } from "../../search/searchText.ts";
import { isInMailboxes, readMailboxCatalog, subjectPrefixOf } from "../sync/envelopeReader.ts";
import { isWantedFile, toFileParams } from "./mailFileSearch.ts";
import { MAX_TEXT_LENGTH } from "./mailWordIndex.ts";

/** Too many texts have a word that starts with fewer letters, which makes typing slow. */
const MIN_TEXT_PREFIX_LENGTH = 4;
/** How many of the newest messages are looked through first for what nearly every mail has. */
const NEWEST_FIRST = 500;

/** SQL that is true for the newest messages `m`, or for none while there are fewer. */
export const IS_AMONG_NEWEST = `m.deleted = 0 AND m.date_received >= (
  SELECT date_received FROM messages WHERE deleted = 0
  ORDER BY date_received DESC LIMIT 1 OFFSET ${String(NEWEST_FIRST)})`;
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

/** Lists the mailboxes of the accounts that are searched. */
export function listMailboxes(db: DatabaseSync, query: MailSearchQuery) {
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

/**
 * SQL for whether a term starts a word in a message `m`, which reads its own texts. The preview is
 * the longest, so it comes last.
 */
function startsWordIn(
  db: DatabaseSync,
  isSent: string,
  { index, places }: Pick<SearchedTerm, "index" | "places">,
): string {
  const isIn = (text: string) =>
    `instr(' ' || fold(substr(coalesce(${text}, ''), 1, ${String(MAX_TEXT_LENGTH)})) || ' ',
      :start${String(index)})`;
  const isInRow = (table: string, id: string) =>
    `EXISTS (SELECT 1 FROM known_${table} WHERE id = ${id} AND ${isIn("text")})`;
  const isToFoundPerson = `(${isSent} AND EXISTS (
    SELECT 1 FROM recipients r JOIN known_addresses known ON known.id = r.address
    WHERE r.message = m.ROWID AND ${isIn("known.text")}))`;
  const conditions = [
    isInRow("subjects", "m.subject"),
    isIn(subjectPrefixOf(db)),
    ...(places.has("addresses") ? [isInRow("addresses", "m.sender")] : []),
    ...(places.has("addresses") && hasTable(db, "recipients") ? [isToFoundPerson] : []),
    ...(places.has("summaries") ? [isInRow("summaries", "m.summary")] : []),
  ];
  return `(${conditions.join(" OR ")})`;
}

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

export function toWordMatch(start: string): string {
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
export interface TermMatch {
  readonly conditions: ReadonlyArray<string>;
  /** The same for only the newest mail, when that is likely to have enough of them. */
  readonly inNewest?: ReadonlyArray<string> | undefined;
  readonly params: Readonly<Record<string, string>>;
}

/** Matches every term in the subject, preview or people, or nothing when no mail has one of them. */
export function matchOutsideText(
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
  const isCommon =
    starts.length > 0 &&
    starts.every((start) => start.length <= 2) &&
    terms.every(({ places }) => !places.has("files"));
  return {
    conditions: terms.map((term) => hasTerm(db, isSent, term)),
    inNewest: isCommon ? terms.map((term) => startsWordIn(db, isSent, term)) : undefined,
    params: toTermParams(starts),
  };
}

/**
 * Matches every term in the text of one message, which the word index keeps together with its
 * subject and people. It only counts for the message it was read from, because Apple Mail gives its
 * number to another one when it rebuilds its index.
 */
export function matchInText(starts: ReadonlyArray<string>): TermMatch {
  const words = starts.map((start) =>
    start.length < MIN_TEXT_PREFIX_LENGTH ? `"${start}"` : toWordMatch(start),
  );
  const withWords = `SELECT rowid FROM words_texts WHERE words_texts MATCH :inText`;
  const isItsText = `EXISTS (SELECT 1 FROM known_texts WHERE id = m.ROWID
    AND global_id IS m.global_message_id AND received_at IS m.date_received)`;
  const isCommon = starts.every((start) => start.length < MIN_TEXT_PREFIX_LENGTH);
  return {
    conditions: [`m.ROWID IN (${withWords})`, isItsText],
    inNewest: isCommon
      ? [
          `m.ROWID IN (${withWords} AND rowid >= (
          SELECT min(m.ROWID) FROM messages m WHERE ${IS_AMONG_NEWEST}))`,
          isItsText,
        ]
      : undefined,
    params: { inText: words.join(" ") },
  };
}

export function isInAnyText(db: DatabaseSync, { params }: TermMatch): boolean {
  const anyText = db.prepare(`SELECT 1 FROM words_texts WHERE words_texts MATCH :inText LIMIT 1`);
  return anyText.get(params) !== undefined;
}
