import type { AvatarTint, ChatSourceId } from "@airdust/contracts";

import { foldText, type SearchTerm } from "./searchText.ts";

export const HONORIFIC_TITLE = /^(dr|mr|mrs|ms|miss|prof|sir|rev)$/;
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
  /** When someone without a chat of their own last wrote in a shared one, or `0`. */
  readonly lastInSharedChatsMs: number;
}

/** Strips a leading honorific title such as "Dr." when another name word follows. */
export function stripHonorificWords(words: ReadonlyArray<string>): ReadonlyArray<string> {
  const [first = ""] = words;
  return words.length > 1 && HONORIFIC_TITLE.test(first) ? words.slice(1) : words;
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

/** Tells what someone is best reached by: their own chat, a new one, or mail. */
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
    const primary = rankReach(person) > rankReach(known) ? person : known;
    joined.set(key, {
      ...primary,
      allNameWords: mergeNameWords(known.allNameWords, person.allNameWords),
      commaNameWords: mergeNameWords(known.commaNameWords, person.commaNameWords),
      namesByAccount: mergeNamesByAccount(known.namesByAccount, person.namesByAccount),
      lastSeenMs: Math.max(known.lastSeenMs, person.lastSeenMs),
      lastInSharedChatsMs: Math.max(known.lastInSharedChatsMs, person.lastInSharedChatsMs),
    });
  }
  return [...joined.values()].sort(
    (a, b) =>
      b.lastSeenMs - a.lastSeenMs ||
      b.lastInSharedChatsMs - a.lastInSharedChatsMs ||
      a.name.localeCompare(b.name),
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
