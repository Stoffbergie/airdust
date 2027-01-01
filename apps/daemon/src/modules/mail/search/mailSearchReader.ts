import type { DatabaseSync } from "node:sqlite";

import { hasTable } from "../../../store/queryRows.ts";
import type { MailEnvelopeRecord } from "../../mailReading.ts";
import {
  buildRangeCondition,
  readComparableAddress,
  type SearchedPeople,
  type SearchNarrowing,
} from "../../search/searchConditions.ts";
import { foldText, parseSearchTerms, type SearchTerm } from "../../search/searchText.ts";
import { identityOfCurrent } from "../store/mailIdentity.ts";
import { findEnvelopeIndex, isShownMail, readEnvelopesByRowId } from "../sync/envelopeReader.ts";
import { isWantedFile, toFileParams } from "./mailFileSearch.ts";
import {
  IS_AMONG_NEWEST,
  isInAnyText,
  listMailboxes,
  type MailSearchQuery,
  matchInText,
  matchOutsideText,
  type TermMatch,
  toWordMatch,
} from "./mailTermMatch.ts";
import { withMailWordIndex } from "./mailWordIndex.ts";

const BATCH_SIZE = 80;
const MAX_TERMS = 30;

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

/** Finds the numbers of the matching messages, newest first, as they are needed. */
function* findMatchingRowIds(
  db: DatabaseSync,
  query: MailSearchQuery,
  { conditions: hasTerms, inNewest, params }: TermMatch,
): Generator<number> {
  const { sender = [], mine, people, fileType } = query.narrowing ?? {};
  const address = readComparableAddress(query.narrowing);
  const senderWords = sender.map((term, index) => [
    `sender${String(index)}`,
    toWordMatch(toFoldedTerm(term)),
  ]);
  const senderParams = address === undefined ? senderWords : [["address", address]];
  const conditions = [
    ...(inNewest === undefined ? hasTerms : [IS_AMONG_NEWEST, ...inNewest]),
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
    ...params,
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

/**
 * Adds the newest matching messages that are not there yet, up to the limit. What nearly every mail
 * has is looked for in the newest mail first, as to find all of it takes long. That only counts
 * when it gives enough, so the same messages are found either way.
 */
function addMatches(
  db: DatabaseSync,
  query: MailSearchQuery,
  match: TermMatch,
  found: Array<MailEnvelopeRecord>,
): void {
  const foundBefore = found.length;
  addMatchesFrom(db, query, match, found);
  const isEnough = found.length >= foundBefore + query.limit;
  if (match.inNewest === undefined || isEnough || query.isSuperseded()) return;
  found.length = foundBefore;
  addMatchesFrom(db, query, { ...match, inNewest: undefined }, found);
}

function addMatchesFrom(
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
