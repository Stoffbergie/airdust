import type { DatabaseSync } from "node:sqlite";

import type { MailContact, NewMessageHints } from "@airdust/contracts";

import { toReplySubject } from "../outbox/replyContext.ts";
import { queryOwnMailAddresses } from "./ownMail.ts";
import { sqlAll } from "./queryRows.ts";

const MAX_CONVERSATIONS = 5000;
const MAX_RECENT_MAILS = 2000;
const MAX_PEOPLE = 20;
/** Words that say nothing about what a mail is about. */
const FILLER = new Set(["and", "are", "for", "from", "fwd", "the", "with", "you", "your"]);
/** Addresses nobody reads, which are no use as somebody to write to. */
const MACHINE_RE = /no-?_?reply|do-?_?not-?_?reply|notif|newsletter|mailer|bounce/i;
const SUBJECT_PREFIX_RE = /^(?:(?:re|fwd?|aw|sv|vs)\s*:\s*)+/i;

function normalizeSubject(subject: string): string {
  return subject.trim().replace(SUBJECT_PREFIX_RE, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/** Splits a subject into words that tell subjects apart, a short one like "Q4" included. */
function toWords(subject: string): ReadonlyArray<string> {
  const words = subject.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return [...new Set(words)].filter(
    (word) => (word.length > 2 || /^\p{L}+\p{N}+$/u.test(word)) && !FILLER.has(word),
  );
}

function countSharedWords(wanted: ReadonlyArray<string>, title: string): number {
  const words = toWords(title);
  const used = new Set<number>();
  for (const start of [...wanted].toSorted((a, b) => b.length - a.length)) {
    const index = words.findIndex((word, idx) => !used.has(idx) && word.startsWith(start));
    if (index >= 0) used.add(index);
  }
  return used.size;
}

function queryThreadsWith(
  db: DatabaseSync,
  accountId: string,
  addresses: ReadonlyArray<string>,
  threadIds: ReadonlyArray<string>,
): ReadonlySet<string> {
  const wanted = new Set(addresses.map((address) => address.toLowerCase()));
  if (wanted.size === 0 || threadIds.length === 0) return new Set();
  const rows = sqlAll<{ readonly thread_id: string; readonly sender_email: string }>(
    db,
    `SELECT DISTINCT thread_id, sender_email FROM items
     WHERE account_id = ? AND source = 'mail' AND sender_email != ''
       AND thread_id IN (SELECT value FROM json_each(?))`,
    accountId,
    JSON.stringify(threadIds),
  );
  const matched = new Set<string>();
  for (const row of rows) {
    if (wanted.has(row.sender_email.toLowerCase())) matched.add(row.thread_id);
  }
  return matched;
}

/**
 * Finds the conversation of an account that a new subject seems to be about: two of its words are
 * in there, or one of them and somebody the mail goes to.
 */
function findGoing(
  db: DatabaseSync,
  { accountId, subject, chosen }: NewMessage,
): { readonly id: string; readonly title: string; readonly thread_id: string } | undefined {
  const wanted = toWords(subject);
  const normalizedWanted = normalizeSubject(subject);
  if (wanted.length === 0 && normalizedWanted.length === 0) return undefined;
  const conversations = sqlAll<{
    readonly id: string;
    readonly title: string;
    readonly thread_id: string;
  }>(
    db,
    `SELECT id, title, thread_id FROM inbox_items
     WHERE account_id = ? AND kind = 'mail' AND state IN ('open', 'snoozed', 'settled', 'archived')
     ORDER BY arrived_at DESC LIMIT ?`,
    accountId,
    MAX_CONVERSATIONS,
  );
  const candidates = conversations
    .map((row) => ({
      row,
      shared: countSharedWords(wanted, row.title),
      isExact: normalizedWanted.length > 0 && normalizeSubject(row.title) === normalizedWanted,
    }))
    .filter(({ shared, isExact }) => isExact || shared > 0);
  if (candidates.length === 0) return undefined;
  const candidateThreadIds = [...new Set(candidates.map(({ row }) => row.thread_id))];
  const threadsWithChosen = queryThreadsWith(db, accountId, chosen, candidateThreadIds);
  const [best] = candidates
    .map(({ row, shared, isExact }) => ({
      row,
      isExact,
      score: shared + (threadsWithChosen.has(row.thread_id) ? 0.5 : 0),
    }))
    .filter(({ isExact, score }) => isExact || score > 1)
    .sort((a, b) => Number(b.isExact) - Number(a.isExact) || b.score - a.score);
  return best?.row;
}

interface WriterRow {
  readonly name: string;
  readonly email: string;
  readonly latest_at: number;
}

function mergeWriters(
  firstRows: ReadonlyArray<WriterRow>,
  recentRows: ReadonlyArray<WriterRow>,
): ReadonlyArray<MailContact> {
  const byEmail = new Map<
    string,
    { name: string; readonly email: string; inFirst: boolean; latestAt: number }
  >();
  const addRows = (rows: ReadonlyArray<WriterRow>, isFirst: boolean) => {
    for (const row of rows) {
      const key = row.email.toLowerCase();
      const existing = byEmail.get(key);
      if (existing === undefined) {
        byEmail.set(key, {
          name: row.name,
          email: row.email,
          inFirst: isFirst,
          latestAt: row.latest_at,
        });
        continue;
      }
      if (existing.name === "" && row.name !== "") existing.name = row.name;
      if (isFirst) existing.inFirst = true;
      if (row.latest_at > existing.latestAt) existing.latestAt = row.latest_at;
    }
  };
  addRows(firstRows, true);
  addRows(recentRows, false);
  return [...byEmail.values()]
    .toSorted((a, b) => Number(b.inFirst) - Number(a.inFirst) || b.latestAt - a.latestAt)
    .map(({ name, email }) => ({ name, email }));
}

/** Everyone whose mail arrived lately, the newest first, with those of one conversation before. */
function listWriters(
  db: DatabaseSync,
  accountId: string,
  firstThreadId: string,
): ReadonlyArray<MailContact> {
  const recentRows = sqlAll<WriterRow>(
    db,
    `SELECT COALESCE(NULLIF(sender_name, ''), MAX(NULLIF(sender_name, '')), '') AS name,
            sender_email AS email,
            MAX(created_at) AS latest_at
     FROM (
       SELECT sender_name, sender_email, created_at
       FROM items
       WHERE account_id = ? AND source = 'mail' AND sender_email != ''
       ORDER BY created_at DESC
       LIMIT ?
     )
     GROUP BY sender_email
     ORDER BY latest_at DESC`,
    accountId,
    MAX_RECENT_MAILS,
  );
  const firstRows =
    firstThreadId === ""
      ? []
      : sqlAll<WriterRow>(
          db,
          `SELECT COALESCE(NULLIF(sender_name, ''), MAX(NULLIF(sender_name, '')), '') AS name,
                  sender_email AS email,
                  MAX(created_at) AS latest_at
           FROM items
           WHERE account_id = ? AND source = 'mail' AND thread_id = ? AND sender_email != ''
           GROUP BY sender_email`,
          accountId,
          firstThreadId,
        );
  return mergeWriters(firstRows, recentRows);
}

interface NewMessage {
  readonly accountId: string;
  readonly subject: string;
  /** The addresses it goes to so far. */
  readonly chosen: ReadonlyArray<string>;
}

/** What helps to finish a new mail: the conversation it may belong to, and whom to send it to. */
export function queryNewMessageHints(db: DatabaseSync, message: NewMessage): NewMessageHints {
  const going = findGoing(db, message);
  const ownAddresses = queryOwnMailAddresses(db);
  const chosenAddresses = new Set(message.chosen.map((address) => address.toLowerCase()));
  const people = listWriters(db, message.accountId, going?.thread_id ?? "").filter(({ email }) => {
    const at = email.indexOf("@");
    const lower = email.toLowerCase();
    return (
      at > 0 &&
      !ownAddresses.has(lower) &&
      !chosenAddresses.has(lower) &&
      !MACHINE_RE.test(email.slice(0, at))
    );
  });
  return {
    going: going && {
      inboxId: going.id,
      title: going.title,
      replySubject: toReplySubject(going.title),
    },
    people: people.slice(0, MAX_PEOPLE),
  };
}
