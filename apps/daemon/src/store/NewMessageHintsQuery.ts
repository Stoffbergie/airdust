import type { DatabaseSync } from "node:sqlite";

import type { MailContact, NewMessageHints } from "@airdust/contracts";

import { toReplySubject } from "../outbox/replyContext.ts";
import { queryOwnMailAddresses } from "./ownMail.ts";
import { sqlAll } from "./queryRows.ts";

const MAX_CONVERSATIONS = 5000;
const MAX_RECENT_MAILS = 400;
const MAX_PEOPLE = 20;
/** Words that say nothing about what a mail is about. */
const FILLER = new Set(["and", "are", "for", "from", "fwd", "the", "with", "you", "your"]);
/** Addresses nobody reads, which are no use as somebody to write to. */
const MACHINE_RE = /no-?_?reply|do-?_?not-?_?reply|notif|newsletter|mailer|bounce/i;

/** Splits a subject into words that tell subjects apart, a short one like "Q4" included. */
function toWords(subject: string): ReadonlyArray<string> {
  const words = subject.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return [...new Set(words)].filter(
    (word) => (word.length > 2 || /^\p{L}+\p{N}+$/u.test(word)) && !FILLER.has(word),
  );
}

function countSharedWords(wanted: ReadonlyArray<string>, title: string): number {
  const words = toWords(title);
  return wanted.filter((start) => words.some((word) => word.startsWith(start))).length;
}

function queryThreadsWith(
  db: DatabaseSync,
  accountId: string,
  addresses: ReadonlyArray<string>,
): ReadonlySet<string> {
  const rows = sqlAll<{ readonly thread_id: string }>(
    db,
    `SELECT DISTINCT thread_id FROM items
     WHERE account_id = ? AND source = 'mail'
       AND lower(sender_email) IN (SELECT value FROM json_each(?))`,
    accountId,
    JSON.stringify(addresses),
  );
  return new Set(rows.map((row) => row.thread_id));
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
  if (wanted.length === 0) return undefined;
  const threadsWithChosen = queryThreadsWith(db, accountId, chosen);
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
  const [best] = conversations
    .map((row) => {
      const shared = countSharedWords(wanted, row.title);
      return { row, shared, score: shared + (threadsWithChosen.has(row.thread_id) ? 0.5 : 0) };
    })
    .filter(({ shared, score }) => shared > 0 && score > 1)
    .sort((a, b) => b.score - a.score);
  return best?.row;
}

/** Everyone whose mail arrived lately, the newest first, with those of one conversation before. */
function listWriters(
  db: DatabaseSync,
  accountId: string,
  firstThreadId: string,
): ReadonlyArray<MailContact> {
  return sqlAll<{ readonly name: string; readonly email: string }>(
    db,
    `SELECT sender_name AS name, lower(sender_email) AS email FROM
       (SELECT sender_name, sender_email, thread_id, created_at FROM items
        WHERE account_id = ? AND source = 'mail' ORDER BY created_at DESC LIMIT ?)
     GROUP BY lower(sender_email) ORDER BY max(thread_id = ?) DESC, max(created_at) DESC`,
    accountId,
    MAX_RECENT_MAILS,
    firstThreadId,
  );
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
  const people = listWriters(db, message.accountId, going?.thread_id ?? "").filter(
    ({ email }) => email.includes("@") && !ownAddresses.has(email) && !MACHINE_RE.test(email),
  );
  return {
    going: going && {
      inboxId: going.id,
      title: going.title,
      replySubject: toReplySubject(going.title),
    },
    people: people.slice(0, MAX_PEOPLE),
  };
}
