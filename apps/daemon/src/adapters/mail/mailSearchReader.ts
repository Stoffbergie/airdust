import type { DatabaseSync } from "node:sqlite";

import { foldText, type SearchTerm } from "../../store/searchText.ts";
import {
  BACKGROUND_LOCK_WAIT_MS,
  findEnvelopeIndex,
  hasTable,
  isShownMail,
  type MailEnvelopeRecord,
  readEnvelopesByRowId,
  readMailboxCatalog,
  subjectPrefixOf,
  withEnvelopeIndex,
} from "./envelopeReader.ts";
import type { CatalogMailbox } from "./mailboxCatalog.ts";
import { identityOfCurrent } from "./mailIdentity.ts";

const MAX_MATCHES = 40;
const BATCH_SIZE = 200;
const MAX_TERMS = 30;
const MAX_TEXT_LENGTH = 2000;

/** Search over the mail Apple Mail keeps, leaving out what the caller already has or hides. */
export interface MailSearchQuery {
  readonly terms: ReadonlyArray<SearchTerm>;
  readonly accountIds: ReadonlyArray<string>;
  readonly ownAddresses: ReadonlySet<string>;
  readonly isLeftOut: (env: MailEnvelopeRecord) => boolean;
  readonly isSuperseded: () => boolean;
}

/**
 * Rows of one text table with the terms that start a word in them, as bits. `LIKE` rules most rows
 * out first, except those with characters beyond ASCII, which it cannot compare without accents.
 */
function rowsWithTerms(table: string, text: string, termCount: number): string {
  const isLikeTerm = Array.from(
    { length: termCount },
    (_, index) => `text LIKE :pattern${String(index)}`,
  ).join(" OR ");
  return `SELECT id, find_terms(substr(text, 1, ${String(MAX_TEXT_LENGTH)})) AS terms
          FROM (SELECT ROWID AS id, ${text} AS text FROM ${table})
          WHERE ${isLikeTerm} OR octet_length(text) <> length(text)`;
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

/**
 * Mail I sent, with the terms found in the people it went to. It lies in a Sent mailbox, or it is
 * from one of my own addresses and was filed since.
 */
function recipientsWithTerms(
  db: DatabaseSync,
  mailboxes: ReadonlyArray<CatalogMailbox>,
  ownAddresses: ReadonlySet<string>,
): string {
  if (!hasTable(db, "recipients")) return "SELECT 0 AS id, 0 AS terms";
  const sentIds = mailboxes
    .filter(({ role }) => role === "sent")
    .map(({ rowId }) => rowId)
    .join(",");
  const ownIds = db
    .prepare(
      `SELECT ROWID AS id FROM addresses
       WHERE lower(address) IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify([...ownAddresses]))
    .map((row) => Number(row["id"]))
    .join(",");
  const labelled = `UNION SELECT message_id FROM labels WHERE mailbox_id IN (${sentIds})`;
  return `SELECT sent.id, combine_terms(person.terms) AS terms
          FROM (SELECT ROWID AS id FROM messages
                WHERE mailbox IN (${sentIds}) OR sender IN (${ownIds})
                ${hasTable(db, "labels") ? labelled : ""}) sent
          CROSS JOIN recipients r ON r.message = sent.id
          CROSS JOIN person_terms person ON person.id = r.address
          WHERE person.terms > 0 AND EXISTS (SELECT 1 FROM person_terms WHERE terms > 0)
          GROUP BY sent.id`;
}

/** Finds the numbers of the messages that contain every term, newest first. */
function findMatchingRowIds(db: DatabaseSync, query: MailSearchQuery): Array<number> {
  const mailboxes = readMailboxCatalog(db).filter(({ accountId }) =>
    query.accountIds.includes(accountId),
  );
  const terms = [...new Set(query.terms.map(toFoldedTerm))].slice(0, MAX_TERMS);
  db.function("find_terms", (text) => {
    if (query.isSuperseded()) return 0;
    const foldedText = ` ${foldText(String(text))} `;
    return terms.reduce(
      (found, term, index) => found + (foldedText.includes(` ${term}`) ? 2 ** index : 0),
      0,
    );
  });
  db.aggregate("combine_terms", {
    start: 0,
    step: (found, terms) => Number(found) | Number(terms),
  });
  const prefix = subjectPrefixOf(db);
  const statement = db.prepare(
    `WITH subject_terms AS MATERIALIZED (${rowsWithTerms("subjects", "subject", terms.length)}),
       prefix_terms AS MATERIALIZED (
         SELECT prefix, find_terms(substr(prefix, 1, ${String(MAX_TEXT_LENGTH)})) AS terms
         FROM (SELECT DISTINCT ${prefix} AS prefix FROM messages m) WHERE terms > 0),
       summary_terms AS MATERIALIZED (${rowsWithTerms("summaries", "summary", terms.length)}),
       person_terms AS MATERIALIZED (${rowsWithTerms("addresses", "concat_ws(' ', comment, address)", terms.length)}),
       recipient_terms AS MATERIALIZED (${recipientsWithTerms(db, mailboxes, query.ownAddresses)})
     SELECT m.ROWID AS rowId FROM messages m
     LEFT JOIN subject_terms subject ON subject.id = m.subject
     LEFT JOIN prefix_terms prefix ON prefix.prefix = ${prefix}
     LEFT JOIN summary_terms summary ON summary.id = m.summary
     LEFT JOIN person_terms sender ON sender.id = m.sender
     LEFT JOIN recipient_terms recipient ON recipient.id = m.ROWID
     WHERE ${isShownMail(db, mailboxes)}
       AND (coalesce(subject.terms, 0) | coalesce(prefix.terms, 0)
         | coalesce(summary.terms, 0) | coalesce(sender.terms, 0)
         | coalesce(recipient.terms, 0)) = :every
     ORDER BY m.date_received DESC`,
  );
  const patterns = terms.map((term, index) => [
    `pattern${String(index)}`,
    `%${term.replaceAll(" ", "%")}%`,
  ]);
  const every = 2 ** terms.length - 1;
  return statement
    .all({ ...Object.fromEntries(patterns), every })
    .map((row) => Number(row["rowId"]));
}

/**
 * Finds archived, sent, filed and older mail by subject, sender or preview, and sent mail also by
 * who it went to. Newest first.
 */
export function searchAppleMail(query: MailSearchQuery): Array<MailEnvelopeRecord> {
  const found = findEnvelopeIndex();
  if (found === undefined) return [];
  const search = (db: DatabaseSync): Array<MailEnvelopeRecord> => {
    const rowIds = findMatchingRowIds(db, query);
    const matches: Array<MailEnvelopeRecord> = [];
    for (let start = 0; start < rowIds.length; start += BATCH_SIZE) {
      if (matches.length >= MAX_MATCHES || query.isSuperseded()) break;
      const batch = readEnvelopesByRowId(db, rowIds.slice(start, start + BATCH_SIZE))
        .filter((env) => !query.isLeftOut(env))
        .sort((a, b) => b.dateReceivedMs - a.dateReceivedMs);
      for (const env of batch) {
        if (!matches.some((match) => areCopies(match, env))) matches.push(env);
      }
    }
    return matches.slice(0, MAX_MATCHES);
  };
  return withEnvelopeIndex(found.indexPath, search, BACKGROUND_LOCK_WAIT_MS);
}
