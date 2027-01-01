import { isMe } from "../../../search/searchNarrowing.ts";
import { foldText } from "../../../search/searchText.ts";
import type { TimeRange } from "../../../search/searchTimeWords.ts";
import type { ScopedSearchResult } from "../../scoped/scopedSearch.ts";
import { readWhoWrote } from "../../scoped/scopedSearchWords.ts";
import { ArgumentError } from "../callArguments.ts";
import { describeSearch } from "../describeUse.ts";
import { type Entry, type Reader, readEntryText } from "./entryLines.ts";
import type { Question } from "./question.ts";
import { RESULTS, writeResults } from "./resultLines.ts";

/** Enough to look a chat up among all of them. */
export const MOST_CHATS = 100_000;
const NAMES_LENGTH = 500;
const OWN_CHAT =
  /^(?:me|notes? (?:to )?(?:me|self)|(?:(?:messages?|notes?|chat|dm) (?:to |with )?)?(?:myself|self|yourself))$/;
const NO_MORE = "That was all, no more found.";

/** Finds the accounts a short name stands for. */
export function findAccounts(name: string, { scoped }: Reader): ReadonlyArray<string> {
  const wanted = foldText(name);
  const found = scoped.accounts.filter(({ id, name: full }) =>
    foldText(`${full} ${id}`).includes(wanted),
  );
  if (found.length > 0) return found.map(({ id }) => id);
  const names = scoped.accounts.map((account) => account.name).join(", ");
  throw new ArgumentError(
    `No account you may read has "${name}" in its name. There are ${names.slice(0, NAMES_LENGTH)}`,
  );
}

/** Whether this means the chat a person has with themselves, in the words of any app. */
export function meansOwnChat(name: string): boolean {
  return OWN_CHAT.test(foldText(name));
}

/** Whether this is the chat a person has with themselves. */
export function isWithSelf(chat: Entry): boolean {
  return chat["isWithSelf"] === true;
}

/** Whether a chat with oneself goes by this folded name, with or without the `(you)` after it. */
export function isOwnName(chat: Entry, wanted: string): boolean {
  const name = foldText(readEntryText(chat, "name"));
  return name === wanted || name === `${wanted} you`;
}

/**
 * Finds the chat with this id, those that are called this, those the person has with themselves
 * when that is meant, or else those with all of these words in their name.
 */
export function findChats(
  name: string,
  accountIds: ReadonlyArray<string> | undefined,
  { scoped }: Reader,
): ReadonlyArray<string> {
  const page = { offset: 0, limit: MOST_CHATS };
  const { items } = scoped.listChats(page, accountIds);
  const wantedId = scoped.resolveId(name);
  const isWanted = (chat: Entry) => readEntryText(chat, "id") === wantedId;
  if (items.some(isWanted) || scoped.listChats(page).items.some(isWanted)) return [wantedId];
  const wanted = foldText(name.replace(/^#/, ""));
  const chats = items.map((chat) => ({
    id: readEntryText(chat, "id"),
    name: foldText(readEntryText(chat, "name")),
  }));
  const exact = chats.filter((chat) => chat.name === wanted);
  const own = items.filter(
    (chat) => isWithSelf(chat) && (meansOwnChat(wanted) || isOwnName(chat, wanted)),
  );
  if (exact.length === 0 && own.length > 0) return own.map((chat) => readEntryText(chat, "id"));
  const found =
    exact.length > 0
      ? exact
      : chats.filter((chat) => wanted.split(" ").every((word) => chat.name.includes(word)));
  return found.map(({ id }) => id);
}

/** Gives the day that is meant: for what is planned today or the next one, and else the last one. */
export function pickTime(
  { times, kind }: Question,
  { isPlan, nowMs }: { readonly isPlan: boolean; readonly nowMs: number },
): TimeRange | undefined {
  if (!isPlan && kind !== "event") return times[0];
  return times.find(({ toMs }) => toMs > nowMs) ?? times.at(-1);
}

/** Finds the accounts, chats and people to search for, when only some were asked for. */
function findPlaces({ account, chat, person, times }: Question, nowMs: number, reader: Reader) {
  const accountIds = account === undefined ? undefined : findAccounts(account, reader);
  return {
    people:
      person === undefined
        ? undefined
        : reader.scoped.findPeople({ who: person, nowMs, onlyIn: accountIds, range: times[0] }),
    accountIds,
    chatIds: chat === undefined ? undefined : findChats(chat, accountIds, reader),
  };
}

/** What to search for, and whether the meetings of those days are listed elsewhere. */
interface SearchedQuestion {
  readonly text: string;
  readonly question: Question;
  readonly isBesideMeetings: boolean;
  /** Whether only what has every word and is from the time asked for counts. */
  readonly isExact?: boolean;
  readonly nowMs: number;
}

/** Searches at any time, first with the words that were read as a time, as a title can have them. */
async function findAnyTime(
  { words, allWords }: Question,
  find: (query: string) => Promise<ScopedSearchResult>,
): Promise<ScopedSearchResult> {
  if (words === "") return find(words);
  const found = await find(allWords);
  const hasAllWords = found.notAllWords === undefined && found.results.length > 0;
  return hasAllWords ? found : find(words);
}

/** Whether only what the person wrote to someone is asked for. */
export function isToSomeone({ from, person }: Question): boolean {
  return person !== undefined && isMe(from ?? "");
}

function isOnlyTime({ words, hasLink, from, person, chat }: Question): boolean {
  return words === "" && !hasLink && (from ?? person ?? chat) === undefined;
}

/** Whether anything was found that counts, which for an exact search has to have every word. */
function hasAnyFitting(found: ScopedSearchResult, isExact: boolean): boolean {
  const { results, attachments, channels, notAllWords } = found;
  const isAny = [results, attachments, channels].some((list) => list.length > 0);
  return isAny && (!isExact || notAllWords === undefined);
}

/** Says about an empty later page that the first one had results, and whether there may be more. */
function describeEnd(first: ScopedSearchResult, isExact: boolean): string {
  return hasAnyFitting(first, isExact) ? (first.moreNotShown ?? NO_MORE) : "";
}

/** Searches for what was asked, and without the time in it when nothing is from then. */
export async function search(asked: SearchedQuestion, reader: Reader): Promise<string> {
  const { question } = asked;
  const { scoped } = reader;
  const { from, kind, hasLink, hasFile, fileType, skip } = question;
  const places = findPlaces(question, asked.nowMs, reader);
  if (places.chatIds?.length === 0) return "";
  const always = { fromMs: 0, toMs: Number.MAX_SAFE_INTEGER };
  const find = async (query: string, time: TimeRange | undefined, offset = skip) => {
    const range = time ?? (query === "" ? always : undefined);
    const page = { offset, limit: RESULTS };
    const leavesOutEvents = asked.isBesideMeetings || isToSomeone(question) || hasLink;
    const limits = { from, kind, ...places, hasLink, hasFile, fileType, range, leavesOutEvents };
    const request = { query, ...limits, page };
    scoped.recordUse(describeSearch(request, question));
    return scoped.search(request);
  };
  const range = pickTime(question, { isPlan: false, nowMs: asked.nowMs });
  const { words } = question;
  const isExact = asked.isExact === true;
  const found = await find(words, range);
  const answer = hasAnyFitting(found, isExact) ? await writeResults(found, asked, reader) : "";
  if (answer !== "") return answer;
  const end = skip === 0 ? "" : describeEnd(await find(words, range, 0), isExact);
  if (end !== "") return end;
  if (isExact || isOnlyTime(question) || range === undefined) return "";
  const anyTime = await findAnyTime(question, async (query) => find(query, undefined));
  const older = await writeResults(anyTime, asked, reader);
  return older && `Nothing from the time you gave, so this is from any time.\n${older}`;
}

/**
 * Searches for files by name and for mail with files. What has every word and is from the time
 * asked for comes before what does not, and a chat has no mail.
 */
async function searchFiles(asked: SearchedQuestion, reader: Reader): Promise<string> {
  const { question } = asked;
  const inMail = { ...question, kind: "mail", hasFile: true } as const;
  for (const isExact of [true, false]) {
    const files = await search({ ...asked, isExact }, reader);
    if (files !== "") return files;
    if (question.chat !== undefined) continue;
    const mails = await search({ ...asked, question: inMail, isExact }, reader);
    if (mails !== "") return mails === NO_MORE ? mails : `Mail with files:\n${mails}`;
  }
  return "";
}

/** Searches for what someone wrote when that is asked, or else for all that was asked. */
export async function searchWhoWrote(asked: SearchedQuestion, reader: Reader): Promise<string> {
  const { words, times, from, person } = asked.question;
  if (asked.question.kind === "file") return searchFiles(asked, reader);
  const canBeAsked = times.length > 0 && (from ?? person) === undefined;
  const wrote = canBeAsked ? readWhoWrote(words) : undefined;
  if (wrote === undefined) return search(asked, reader);
  const { from: writer, topic } = wrote;
  const question = { ...asked.question, from: writer, words: topic, allWords: topic };
  const written = await search({ ...asked, question, isBesideMeetings: true }, reader);
  return written === "" ? search(asked, reader) : written;
}
