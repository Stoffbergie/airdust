import {
  type CloseName,
  findCloseNames,
  isKnownName,
  type KnownName,
} from "../../../people/store/closestNames.ts";
import { isMe } from "../../../search/searchNarrowing.ts";
import { foldText } from "../../../search/searchText.ts";
import { type Entry, type Reader, readEntryText } from "./entryLines.ts";
import { oneLine, quote } from "./plainLines.ts";
import type { Question } from "./question.ts";
import { findAccounts, findChats, MOST_CHATS } from "./searchQuestion.ts";

const MOST_NAMES = 5;
const MOST_NAME_WORDS = 3;

interface NamedEntry extends KnownName {
  readonly chatId?: string;
}

/** The name in a question that nothing was found for, and among which names it can be. */
interface AskedName {
  readonly part: "chat" | "person" | "from" | "words";
  readonly name: string;
  readonly all: ReadonlyArray<NamedEntry>;
}

/** What to say about a name that is not there, and what to ask instead when that is clear. */
export interface ClosestName {
  readonly note: string;
  readonly meant?: { readonly name: string; readonly text: string; readonly question: Question };
}

interface AskedQuestion {
  readonly text: string;
  readonly question: Question;
  readonly nowMs: number;
}

type AccountIds = ReadonlyArray<string> | undefined;

function findAskedAccounts({ account }: Question, reader: Reader): AccountIds {
  return account === undefined ? undefined : findAccounts(account, reader);
}

function listChats(accountIds: AccountIds, { scoped }: Reader): ReadonlyArray<NamedEntry> {
  const { items } = scoped.listChats({ offset: 0, limit: MOST_CHATS }, accountIds);
  return items.map((chat: Entry) => {
    const name = readEntryText(chat, "name");
    return { name, foldedName: foldText(name), chatId: readEntryText(chat, "id") };
  });
}

/** Reads the words of a question as a name, when they are few and nothing else says who is meant. */
function readWordsAsName(question: Question): string | undefined {
  const { chat, person, from, words, hasAlternatives } = question;
  if ((chat ?? person ?? from) !== undefined || hasAlternatives) return undefined;
  if (words === "" || words.includes('"')) return undefined;
  return words.split(" ").length <= MOST_NAME_WORDS ? words : undefined;
}

/** Finds a name that nobody has in the accounts that are asked about. */
function findUnknownName(
  { question, nowMs }: AskedQuestion,
  accountIds: AccountIds,
  reader: Reader,
): AskedName | undefined {
  const { chat, person, from } = question;
  const { scoped } = reader;
  if (chat !== undefined && findChats(chat, accountIds, reader).length === 0) {
    return { part: "chat", name: chat, all: listChats(accountIds, reader) };
  }
  const people = scoped.listPeople({ nowMs, onlyIn: accountIds });
  const isNobody = (who: string) => {
    if (isMe(who) || who.includes("@")) return false;
    if (isKnownName(who, people)) return false;
    return accountIds !== undefined || scoped.findPeople({ who, nowMs }).names.length === 0;
  };
  if (person !== undefined && isNobody(person)) {
    return { part: "person", name: person, all: people };
  }
  if (from !== undefined && isNobody(from)) return { part: "from", name: from, all: people };
  const name = readWordsAsName(question);
  if (name === undefined || !isNobody(name)) return undefined;
  return { part: "words", name, all: [...people, ...listChats(accountIds, reader)] };
}

/** Says that a chat is there, but not in the account that was asked about. */
function describeOtherAccount({ chat, account }: Question, reader: Reader): string | undefined {
  if (chat === undefined || account === undefined) return undefined;
  if (findChats(chat, undefined, reader).length === 0) return undefined;
  return `${quote(chat)} is not in that account. Leave out account: to look there.`;
}

/** Puts the name that was meant in a question, so that its next page is about the same one. */
function correct(
  { text, question }: AskedQuestion,
  { part, name }: AskedName,
  meant: string,
): { readonly text: string; readonly question: Question } {
  const start = text.toLowerCase().indexOf(name.toLowerCase());
  const needsQuotes = part !== "words" && text[start - 1] !== '"';
  const written = needsQuotes ? `"${meant}"` : meant;
  const corrected = part === "words" ? { words: meant, allWords: meant } : { [part]: meant };
  return {
    text: start < 0 ? text : `${text.slice(0, start)}${written}${text.slice(start + name.length)}`,
    question: { ...question, ...corrected },
  };
}

function writeNames(close: ReadonlyArray<CloseName<NamedEntry>>, { scoped }: Reader): string {
  const names = close.map(({ named: { name, chatId } }) =>
    chatId === undefined ? oneLine(name) : `${scoped.shortenId("chat", chatId)} ${oneLine(name)}`,
  );
  return [...new Set(names)].slice(0, MOST_NAMES).join(", ");
}

/** Finds which name was meant when nothing has the one in a question, as names are easy to misspell. */
export function findClosestName(asked: AskedQuestion, reader: Reader): ClosestName | undefined {
  const accountIds = findAskedAccounts(asked.question, reader);
  const unknown = findUnknownName(asked, accountIds, reader);
  if (unknown === undefined) return undefined;
  const { part, name, all } = unknown;
  const close = findCloseNames(name, all).filter(
    ({ missing }) => missing === 0 || part !== "words",
  );
  const [first] = close;
  const problem = part === "chat" ? `No chat you may read is called ${quote(name)}.` : "";
  const elsewhere = describeOtherAccount(asked.question, reader);
  if (first === undefined || (first.missing > 0 && elsewhere !== undefined)) {
    if (elsewhere !== undefined) return { note: elsewhere };
    return part === "chat"
      ? { note: `${problem} Leave out in: to search all of them.` }
      : undefined;
  }
  if (first.missing + first.typos === 0) return undefined;
  const equallyClose = close.filter(
    ({ missing, typos }) => missing === first.missing && typos === first.typos,
  );
  const names = new Set(equallyClose.map(({ named }) => named.foldedName));
  if (first.missing > 0 || names.size > 1) {
    return { note: `${problem} Closest names: ${writeNames(close, reader)}.`.trim() };
  }
  const meant = first.named.name;
  return {
    note: `Nobody and nothing is called ${quote(name)}. Is ${quote(meant)} meant? Ask the person before you write to them. This is for ${quote(meant)}:`,
    meant: { name: meant, ...correct(asked, unknown, meant) },
  };
}

/**
 * Finds whose name was meant when a search found other things with a part of it. Nothing for a
 * single word, which a search only finds when it is right.
 */
export function suggestPerson(
  { question, nowMs }: AskedQuestion,
  reader: Reader,
): string | undefined {
  const name = readWordsAsName(question);
  if (name === undefined || !name.includes(" ") || question.skip > 0) return undefined;
  const onlyIn = findAskedAccounts(question, reader);
  const people = reader.scoped.listPeople({ nowMs, onlyIn });
  const [first, second] = findCloseNames(name, people).filter(({ missing }) => missing === 0);
  if (first === undefined || first.typos === 0) return undefined;
  const isUnclear =
    second?.typos === first.typos && second.named.foldedName !== first.named.foldedName;
  if (isUnclear) return undefined;
  const meant = oneLine(first.named.name);
  return `Nobody is called ${quote(name)}. If ${quote(meant)} is meant, look that up.`;
}
