import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, ChatSourceId } from "@airdust/contracts";
import { isUnreadAddress } from "@airdust/shared/automaticMail";

import { toPersonKey } from "./personPictures.ts";
import { sqlAll } from "./queryRows.ts";
import { foldText, type SearchTerm } from "./searchText.ts";
import { isUnnamedChat } from "./unnamedChat.ts";

const RECENT_MAILS_PER_ACCOUNT = 500;
const ANNOUNCING_ADDRESS =
  /^(notifications?|mailer-daemon|postmaster|bounces?|newsletters?|alerts?)\b/i;
const HONORIFIC_TITLE = /^(dr|mr|mrs|ms|miss|prof|sir|rev)$/;
const CHAT_ID = /^\d+:/;
const MIN_FIRST_NAME_LENGTH = 2;

/** Someone the person has mail or a chat with, as one account knows them. */
export interface KnownPerson {
  readonly accountId: string;
  readonly source: "mail" | ChatSourceId;
  readonly name: string;
  readonly firstName: string;
  /** The name as folded words. */
  readonly nameWords: ReadonlyArray<string>;
  /** All folded display names known for this person across accounts in view. */
  readonly allNameWords: ReadonlyArray<ReadonlyArray<string>>;
  /** Folded display names whose original stored display name contained a comma (e.g. "Doe, Jane"). */
  readonly commaNameWords: ReadonlyArray<ReadonlyArray<string>>;
  /** Folded display names keyed by the account where that name is used. */
  readonly namesByAccount: ReadonlyMap<string, ReadonlyArray<ReadonlyArray<string>>>;
  readonly email: string | undefined;
  readonly chatId: string | undefined;
  readonly subjectId: string;
  /** How messages in a chat account say who wrote them, or empty for mail. */
  readonly personKey: string;
  readonly initials: string;
  readonly tint: AvatarTint;
  /** When something last came from them, or `0` when that is not known. */
  readonly lastSeenMs: number;
}

function isAutomated(address: string): boolean {
  return isUnreadAddress(address) || ANNOUNCING_ADDRESS.test(address);
}

interface PersonRow {
  readonly account_id: string;
  readonly source: "mail" | ChatSourceId;
  readonly subject_id: string;
  readonly value_norm: string;
  readonly display_name: string;
  readonly initials: string;
  readonly tint: string;
  readonly chat_id: string | null;
  readonly chat_at: number | null;
}

/** Everyone in the mail accounts, and everyone with a chat of their own. A group is nobody. */
const PEOPLE_SQL = `
  SELECT e.account_id, e.source, e.subject_id, e.value_norm, e.display_name, e.initials, e.tint,
         c.id AS chat_id,
         (SELECT max(i.created_at) FROM items i WHERE i.container_id = c.id) AS chat_at
  FROM identity_endpoints e
  LEFT JOIN containers c ON c.id = e.dm_id AND c.is_included = 1
  WHERE e.is_self = 0 AND (e.source = 'mail' OR (c.id IS NOT NULL
    AND (e.value_norm != c.external_id OR c.external_id LIKE '%@unq.gbl.spaces')))`;

interface ChatPersonRow {
  readonly account_id: string;
  readonly person_key: string;
  readonly email: string;
  readonly is_bot: number;
}

/** Reads what Teams and Slack tell about the people in chats. */
function readChatPeople(db: DatabaseSync): ReadonlyMap<string, ChatPersonRow> {
  const rows = sqlAll<ChatPersonRow>(
    db,
    `SELECT account_id, person_key, email, is_bot FROM chat_people`,
  );
  return new Map(rows.map((row) => [`${row.account_id} ${row.person_key}`, row]));
}

function readPersonKey(row: PersonRow): string {
  return row.source === "mail" ? "" : toPersonKey(row.value_norm);
}

function readAddress(row: PersonRow, chatPerson: ChatPersonRow | undefined): string | undefined {
  if (chatPerson !== undefined && chatPerson.email !== "") return chatPerson.email;
  const isAddress = row.value_norm.includes("@") && !CHAT_ID.test(row.value_norm);
  return isAddress ? row.value_norm : undefined;
}

function readLastMailMoments(db: DatabaseSync): ReadonlyMap<string, number> {
  const moments = new Map<string, number>();
  const mailAccounts = sqlAll<{ readonly id: string }>(
    db,
    `SELECT id FROM accounts WHERE source = 'mail' AND enabled = 1`,
  );
  for (const { id } of mailAccounts) {
    const newest = sqlAll<{ readonly email: string; readonly created_at: number }>(
      db,
      `SELECT lower(sender_email) AS email, created_at FROM items
       WHERE account_id = ? AND source = 'mail' AND sender_email <> ''
       ORDER BY created_at DESC LIMIT ?`,
      id,
      RECENT_MAILS_PER_ACCOUNT,
    );
    for (const { email, created_at } of newest) {
      const key = `${id} ${email}`;
      if (!moments.has(key)) moments.set(key, created_at);
    }
  }
  return moments;
}

/** Strips a leading honorific title such as "Dr." when another name word follows. */
export function stripHonorificWords(words: ReadonlyArray<string>): ReadonlyArray<string> {
  const [first = ""] = words;
  return words.length > 1 && HONORIFIC_TITLE.test(first) ? words.slice(1) : words;
}

function readFirstName(displayName: string): string {
  const rawParts = displayName.trim().split(/\s+/);
  const first = rawParts[0] ?? displayName;
  const second = rawParts[1];
  const picked = second !== undefined && HONORIFIC_TITLE.test(foldText(first)) ? second : first;
  return picked.replace(/[^\p{L}\p{N}]+$/u, "");
}

function isPersonName(name: string): boolean {
  return !name.includes("@") && !isUnnamedChat(name) && /\p{L}/u.test(name);
}

/** Orders mail people alike in every other way. Chat people stay in the order they are stored in. */
function readMailSubject(person: KnownPerson): string {
  return person.source === "mail" ? person.subjectId : "";
}

/** Lists the people of every account, the one heard from last first. */
export function readKnownPeople(db: DatabaseSync): Array<KnownPerson> {
  const lastMails = readLastMailMoments(db);
  const chatPeople = readChatPeople(db);
  return sqlAll<PersonRow>(db, PEOPLE_SQL)
    .flatMap((row) => {
      const personKey = readPersonKey(row);
      const chatPerson = chatPeople.get(`${row.account_id} ${personKey}`);
      const email = readAddress(row, chatPerson);
      const isPerson = isPersonName(row.display_name) && !isAutomated(email ?? "");
      if (!isPerson || chatPerson?.is_bot === 1) return [];
      const lastMailMs =
        row.source === "mail" && email !== undefined
          ? (lastMails.get(`${row.account_id} ${email.toLowerCase()}`) ?? 0)
          : 0;
      const rawWords = foldText(row.display_name).split(" ");
      const nameWords = stripHonorificWords(rawWords);
      const allNameWords = nameWords.length < rawWords.length ? [nameWords, rawWords] : [rawWords];
      return [
        {
          accountId: row.account_id,
          source: row.source,
          name: row.display_name,
          firstName: readFirstName(row.display_name),
          nameWords,
          allNameWords,
          commaNameWords: row.display_name.includes(",") ? allNameWords : [],
          namesByAccount: new Map([[row.account_id, allNameWords]]),
          email,
          chatId: row.chat_id ?? undefined,
          subjectId: row.subject_id,
          personKey,
          initials: row.initials,
          tint: row.tint as AvatarTint,
          lastSeenMs: Math.max(row.chat_at ?? 0, lastMailMs),
        },
      ];
    })
    .sort(
      (a, b) =>
        b.lastSeenMs - a.lastSeenMs ||
        a.name.localeCompare(b.name) ||
        readMailSubject(a).localeCompare(readMailSubject(b)),
    );
}

function mergeNameWords(
  first: ReadonlyArray<ReadonlyArray<string>>,
  second: ReadonlyArray<ReadonlyArray<string>>,
): Array<ReadonlyArray<string>> {
  const seen = new Set(first.map((words) => words.join(" ")));
  const merged = [...first];
  for (const words of second) {
    const key = words.join(" ");
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(words);
  }
  return merged;
}

function mergeNamesByAccount(
  first: ReadonlyMap<string, ReadonlyArray<ReadonlyArray<string>>>,
  second: ReadonlyMap<string, ReadonlyArray<ReadonlyArray<string>>>,
): Map<string, ReadonlyArray<ReadonlyArray<string>>> {
  const merged = new Map(first);
  for (const [accountId, names] of second) {
    const existing = merged.get(accountId);
    merged.set(accountId, existing === undefined ? names : mergeNameWords(existing, names));
  }
  return merged;
}

/** Tells what someone is best reached by: their own chat, a chat account, or mail. */
export function rankReach({ chatId, source }: KnownPerson): number {
  if (chatId !== undefined) return 2;
  return source === "mail" ? 0 : 1;
}

/** Puts together what several accounts know of one person, who has the same address in each. */
export function joinSamePeople(people: ReadonlyArray<KnownPerson>): Array<KnownPerson> {
  const joined = new Map<string, KnownPerson>();
  for (const person of people) {
    const key = person.email?.toLowerCase() ?? `${person.accountId} ${person.subjectId}`;
    const known = joined.get(key);
    if (known === undefined) {
      joined.set(key, person);
      continue;
    }
    const primary = known.chatId === undefined && person.chatId !== undefined ? person : known;
    joined.set(key, {
      ...primary,
      allNameWords: mergeNameWords(known.allNameWords, person.allNameWords),
      commaNameWords: mergeNameWords(known.commaNameWords, person.commaNameWords),
      namesByAccount: mergeNamesByAccount(known.namesByAccount, person.namesByAccount),
      lastSeenMs: Math.max(known.lastSeenMs, person.lastSeenMs),
    });
  }
  return [...joined.values()].sort(
    (a, b) => b.lastSeenMs - a.lastSeenMs || a.name.localeCompare(b.name),
  );
}

/**
 * Tells how many typed words, from the first one on, a name starts with. One typed word can be two
 * words of the name, as in "Anne-Marie".
 */
export function countMatchingWords(
  nameWords: ReadonlyArray<string>,
  typed: ReadonlyArray<string>,
): number {
  let position = 0;
  for (const [count, word] of typed.entries()) {
    const wordParts = word.split(" ");
    const isInName = wordParts.every((part, index) => nameWords[position + index] === part);
    if (!isInName) return count;
    position += wordParts.length;
  }
  return typed.length;
}

/** Tells how many words, from the first one on, are the name of one of these people. */
export function countNameWords(
  people: ReadonlyArray<KnownPerson>,
  words: ReadonlyArray<string>,
): number {
  const [first = ""] = words;
  if (first.length < MIN_FIRST_NAME_LENGTH) return 0;
  let most = 0;
  for (const { allNameWords } of people) {
    for (const nameWords of allNameWords) {
      most = Math.max(most, countMatchingWords(nameWords, words));
    }
  }
  return most;
}

/** Like `countNameWords`, matching only stored display names that originally contained a comma. */
export function countCommaNameWords(
  people: ReadonlyArray<KnownPerson>,
  words: ReadonlyArray<string>,
): number {
  const [first = ""] = words;
  if (first.length < MIN_FIRST_NAME_LENGTH) return 0;
  let most = 0;
  for (const { commaNameWords } of people) {
    for (const nameWords of commaNameWords) {
      most = Math.max(most, countMatchingWords(nameWords, words));
    }
  }
  return most;
}

/** Finds the people a name can mean, the one heard from last first. */
export function findPeopleNamed(
  people: ReadonlyArray<KnownPerson>,
  name: ReadonlyArray<SearchTerm>,
): Array<KnownPerson> {
  const words = name.map((term) => foldText(term.text));
  return people.filter(({ allNameWords }) =>
    allNameWords.some((nameWords) => countMatchingWords(nameWords, words) === words.length),
  );
}

/** Sender terms split between safe global terms (typed name + email) and per-account aliases. */
export interface SenderFilter {
  readonly global: ReadonlyArray<SearchTerm>;
  readonly byAccount: ReadonlyMap<string, ReadonlyArray<SearchTerm>>;
}

function addAccountAliases(
  byAccount: Map<string, Array<SearchTerm>>,
  accountId: string,
  nameLists: ReadonlyArray<ReadonlyArray<string>>,
  globalSeen: ReadonlySet<string>,
): void {
  const existing = byAccount.get(accountId) ?? [];
  const seen = new Set([...globalSeen, ...existing.map((term) => term.text)]);
  for (const words of nameLists) {
    const folded = foldText(words.join(" "));
    if (folded === "" || seen.has(folded)) continue;
    seen.add(folded);
    existing.push({ text: folded, isPhrase: true });
  }
  if (existing.length > 0) byAccount.set(accountId, existing);
}

/** Splits known sender phrases into global typed/email terms and account-scoped display aliases. */
export function senderTermsOf(
  people: ReadonlyArray<KnownPerson>,
  who: ReadonlyArray<SearchTerm>,
  knownByAddress: ReadonlyArray<KnownPerson> = [],
): SenderFilter {
  const typed = who.map((term) => term.text).join(" ");
  const globalSeen = new Set([foldText(typed)]);
  const global: Array<SearchTerm> = [{ text: typed, isPhrase: true }];
  const matched = [...findPeopleNamed(people, who), ...knownByAddress];
  for (const person of matched) {
    const foldedEmail = foldText(person.email ?? "");
    if (foldedEmail === "" || globalSeen.has(foldedEmail)) continue;
    globalSeen.add(foldedEmail);
    global.push({ text: foldedEmail, isPhrase: true });
  }
  const byAccount = new Map<string, Array<SearchTerm>>();
  for (const person of matched) {
    for (const [accountId, nameLists] of person.namesByAccount) {
      addAccountAliases(byAccount, accountId, nameLists, globalSeen);
    }
  }
  return { global, byAccount };
}
