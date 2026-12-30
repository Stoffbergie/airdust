import { formatLocalIso } from "../../store/ScopedItem.ts";
import type { ScopedSearchResult } from "../../store/scopedSearch.ts";
import { findTopic, readWhoWrote } from "../../store/scopedSearchWords.ts";
import { isMe } from "../../store/searchNarrowing.ts";
import { foldText } from "../../store/searchText.ts";
import type { TimeRange } from "../../store/searchTimeWords.ts";
import { ArgumentError } from "../callArguments.ts";
import { describeList, describeSearch } from "../describeUse.ts";
import { type Entry, type Reader, readEntryText } from "./entryLines.ts";
import { canReadCalendar, NO_CALENDAR, writeEventsByDay } from "./eventLines.ts";
import { writeFreeTimes } from "./freeTime.ts";
import { ALL_KINDS, describeMissing, WRITTEN_KINDS } from "./missingLines.ts";
import { openOne } from "./openItems.ts";
import { writePerson } from "./personLines.ts";
import { joinParts, quote, writeDay } from "./plainLines.ts";
import type { Question } from "./question.ts";
import { FEW, RESULTS, writeResults } from "./resultLines.ts";
import { writeInState } from "./stateLines.ts";

const EVENTS = 40;
const MOST_CHATS = 100_000;
const NAMES_LENGTH = 500;
/** The last moment a date can have. */
const LAST_MS = 8_640_000_000_000_000 - 86_400_000;
const NOTHING = "Nothing found";

/** Finds the accounts a short name stands for. */
function findAccounts(name: string, { scoped }: Reader): ReadonlyArray<string> {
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

/**
 * Finds the chat with this id, those that are called this, or else those with all of these words in
 * their name.
 */
function findChats(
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
  const found =
    exact.length > 0
      ? exact
      : chats.filter((chat) => wanted.split(" ").every((word) => chat.name.includes(word)));
  if (found.length > 0) return found.map(({ id }) => id);
  throw new ArgumentError(`No chat you may read has "${name}" in its name`);
}

/** Opens the chat that is called exactly this, unless it is a direct one, which a person has. */
async function openChatCalled(name: string, reader: Reader): Promise<string | undefined> {
  const wanted = foldText(name).replace(/^#/, "");
  const { items } = reader.scoped.listChats({ offset: 0, limit: MOST_CHATS });
  const isExact = (one: Entry) =>
    readEntryText(one, "name").toLowerCase() === name.toLowerCase().replace(/^#/, "");
  const [chat, ...others] = items
    .filter(
      (one) => one["kind"] !== "direct message" && foldText(readEntryText(one, "name")) === wanted,
    )
    .toSorted((a, b) => Number(isExact(b)) - Number(isExact(a)));
  if (chat === undefined) return undefined;
  const opened = await openOne(readEntryText(chat, "id"), reader);
  const ids = others.map((one) => reader.scoped.shortenId("chat", readEntryText(one, "id")));
  const note = ids.length === 0 ? "" : `Other chats with this name: ${ids.join(", ")}`;
  return opened && joinParts([opened, note], "\n\n");
}

/** Whether these are whole words of a name, or an address, as the start of one can be any word. */
function isCalled(
  person: { readonly name?: unknown; readonly email?: unknown },
  who: string,
): boolean {
  const names = foldText(String(person.name)).split(" ");
  const isAddress = String(person.email).toLowerCase() === who.toLowerCase();
  return (
    isAddress ||
    foldText(who)
      .split(" ")
      .every((word) => names.includes(word))
  );
}

/** Tells what is recent with the person that is called this, the one heard from last if several. */
async function findPerson(who: string, reader: Reader, nowMs: number): Promise<string | undefined> {
  const { scoped } = reader;
  const outcome = await scoped.readPerson({ who, nowMs, limit: RESULTS });
  scoped.recordUse(describeSearch({ query: who }));
  if (outcome.found === "nobody") return undefined;
  if (outcome.found === "one") {
    return isCalled(outcome, who) ? writePerson(outcome, reader) : undefined;
  }
  const choices = outcome.choices.filter((one) => isCalled(one, who));
  const heardAt = (one: Entry) => Date.parse(readEntryText(one, "lastHeardFrom")) || 0;
  const [first, ...others] = choices.toSorted((a, b) => heardAt(b) - heardAt(a));
  if (first === undefined) return undefined;
  const likelyWho = readEntryText(first, "who");
  const likely = await scoped.readPerson({ who: likelyWho, nowMs, limit: RESULTS });
  if (likely.found !== "one") return undefined;
  if (others.length === 0) return writePerson(likely, reader);
  const names = others.map((one) =>
    joinParts([readEntryText(one, "name"), readEntryText(one, "who")], " "),
  );
  return `${writePerson(likely, reader)}\nOthers with this name: ${names.slice(0, FEW).join(", ")}`;
}

/** Gives the day that is meant: for what is planned today or the next one, and else the last one. */
function pickTime(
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
function isToSomeone({ from, person }: Question): boolean {
  return person !== undefined && isMe(from ?? "");
}

function isOnlyTime({ words, hasLink, from, person, chat }: Question): boolean {
  return words === "" && !hasLink && (from ?? person ?? chat) === undefined;
}

/** Searches for what was asked, and without the time in it when nothing is from then. */
async function search(asked: SearchedQuestion, reader: Reader): Promise<string> {
  const { question } = asked;
  const { scoped } = reader;
  const { from, kind, hasLink, hasFile, fileType, skip } = question;
  const places = findPlaces(question, asked.nowMs, reader);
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
  const answer = await writeResults(await find(words, range), asked, reader);
  if (answer !== "" || isOnlyTime(question) || range === undefined) return answer;
  if (skip > 0 && (await find(words, range, 0)).results.length > 0) return "";
  const anyTime = await findAnyTime(question, async (query) => find(query, undefined));
  const older = await writeResults(anyTime, asked, reader);
  return older && `Nothing from the time you gave, so this is from any time.\n${older}`;
}

/** Searches for files by name, and when none is found for mail with files, by all that is in it. */
async function searchFiles(asked: SearchedQuestion, reader: Reader): Promise<string> {
  const files = await search(asked, reader);
  if (files !== "") return files;
  const fromStart = { ...asked, question: { ...asked.question, skip: 0 } };
  if (asked.question.skip > 0 && (await search(fromStart, reader)) !== "") return "";
  const question = { ...asked.question, kind: "mail", hasFile: true } as const;
  const mails = await search({ ...asked, question }, reader);
  return mails && `No file has such a name. Mail with files:\n${mails}`;
}

/** Searches for what someone wrote when that is asked, or else for all that was asked. */
async function searchWhoWrote(asked: SearchedQuestion, reader: Reader): Promise<string> {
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

/** Says which days a time is about, such as `from Mon 28 Dec on`. */
function describeSpan({ fromMs, toMs }: TimeRange, { now }: Reader): string {
  const [first, last] = [fromMs, Math.min(toMs, LAST_MS) - 1].map((atMs) =>
    writeDay(formatLocalIso(atMs), now),
  );
  if (first === last) return `on ${first}`;
  if (toMs > LAST_MS) return `from ${first} on`;
  return fromMs === 0 ? `up to ${last}` : `from ${first} to ${last}`;
}

/** Tells what is on in some days, and what was written on them. */
async function describeDays(text: string, question: Question, nowMs: number, reader: Reader) {
  const asked = { text, isBesideMeetings: true, nowMs };
  if (question.skip > 0) return search({ ...asked, question }, reader);
  const range = pickTime(question, { isPlan: true, nowMs }) ?? { fromMs: nowMs, toMs: nowMs };
  const { events, hasMoreEvents } = reader.scoped.calendar.listEvents(range, {
    offset: 0,
    limit: EVENTS,
  });
  reader.scoped.recordUse(describeList("calendar", events.length));
  const past = { ...question, times: [{ ...range, toMs: Math.min(range.toMs, nowMs) }] };
  const hasBegun = range.fromMs < nowMs;
  const missing = describeMissing({ kinds: WRITTEN_KINDS, accountIds: undefined }, reader);
  const cameIn = hasBegun ? await search({ ...asked, question: past }, reader) : "";
  const noMeetings = canReadCalendar(reader)
    ? `No meetings ${describeSpan(range, reader)}.`
    : NO_CALENDAR;
  return joinParts(
    [
      events.length === 0 ? noMeetings : writeEventsByDay(events, reader),
      hasMoreEvents ? `Only the first ${String(EVENTS)} are listed here.` : "",
      cameIn === "" ? "" : `\nMAIL, CHATS AND OTHERS\n${cameIn}`,
      hasBegun && cameIn === "" ? `Nothing else found. ${missing}`.trim() : "",
    ],
    "\n",
  );
}

/** Finds a chat or a person when the question is about nothing more than their name. */
async function findByName(
  { words, allWords, times, skip, hasAlternatives }: Question,
  nowMs: number,
  reader: Reader,
): Promise<string | undefined> {
  const hasTimeLimit = times.length > 0 && words === allWords;
  if (words === "" || words.includes('"') || hasTimeLimit || skip > 0) return undefined;
  if (hasAlternatives) return undefined;
  const name = findTopic(allWords);
  if (name === "") return undefined;
  const chat = (await openChatCalled(allWords, reader)) ?? (await openChatCalled(name, reader));
  return chat ?? findPerson(name, reader, nowMs);
}

/** Says when the person is free, in all calendars that may be read. */
function findFreeTimes(
  question: Question,
  { minutes, nowMs }: { readonly minutes: number; readonly nowMs: number },
  reader: Reader,
): string {
  const { words, from, person, chat, kind, account, state, hasLink } = question;
  const isLimited = (from ?? person ?? chat ?? kind ?? account ?? state) !== undefined;
  if (words !== "" || isLimited || hasLink) {
    throw new ArgumentError("free: only goes with a time, like free:30m tomorrow");
  }
  return writeFreeTimes({ minutes, range: question.times[0], nowMs }, reader);
}

/** Answers a question that is only a time or a name, without anything that limits it. */
async function answerPlainly(
  text: string,
  { question, nowMs }: { readonly question: Question; readonly nowMs: number },
  reader: Reader,
): Promise<string | undefined> {
  const { words, from, person, kind, account, times, hasLink } = question;
  if ((from ?? person ?? kind ?? account) !== undefined || hasLink) return undefined;
  if (words === "" && times.length > 0) return describeDays(text, question, nowMs, reader);
  return findByName(question, nowMs, reader);
}

/** Lists the kinds a question is about. Whoever names an account knows what else it does not have. */
function listLookedFor(question: Question) {
  if (question.kind !== undefined) return [question.kind];
  if (question.account !== undefined) return [];
  return question.hasLink || isToSomeone(question) ? WRITTEN_KINDS : ALL_KINDS;
}

/** Answers one question: a day, a chat or person by name, or else what a search for it finds. */
export async function answerQuestion(
  text: string,
  { question, nowMs }: { readonly question: Question; readonly nowMs: number },
  reader: Reader,
): Promise<string> {
  const { kind, account, state, freeFor } = question;
  if (freeFor !== undefined) return findFreeTimes(question, { minutes: freeFor, nowMs }, reader);
  const accountIds = account === undefined ? undefined : findAccounts(account, reader);
  if (state !== undefined) {
    return writeInState(text, { question, state, accountIds, nowMs }, reader);
  }
  const direct = await answerPlainly(text, { question, nowMs }, reader);
  if (direct !== undefined) return direct;
  const found = await searchWhoWrote({ text, question, isBesideMeetings: false, nowMs }, reader);
  if (found !== "") return found;
  const hasSentFiles = kind === "file" && question.person !== undefined;
  return joinParts(
    [
      `${NOTHING} for ${quote(text)}.`,
      describeMissing({ kinds: listLookedFor(question), accountIds }, reader),
      hasSentFiles ? "Files in mail the person sent are not looked at." : "",
    ],
    " ",
  );
}
