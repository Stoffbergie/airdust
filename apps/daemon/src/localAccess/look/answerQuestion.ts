import { formatLocalIso } from "../../store/ScopedItem.ts";
import { foldText } from "../../store/searchText.ts";
import type { TimeRange } from "../../store/searchTimeWords.ts";
import { ArgumentError } from "../callArguments.ts";
import { describeList, describeSearch } from "../describeUse.ts";
import { type Entry, type Reader, readEntryText } from "./entryLines.ts";
import { canReadCalendar, NO_CALENDAR, writeEventsByDay } from "./eventLines.ts";
import { openOne } from "./openItems.ts";
import { writePerson } from "./personLines.ts";
import { joinParts, quote, writeDay } from "./plainLines.ts";
import type { Question } from "./question.ts";
import { FEW, RESULTS, writeResults } from "./resultLines.ts";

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

/** Gives the day that is meant: for what is planned the next one, and else the last one. */
function pickTime({ times, kind }: Question, isPlan: boolean): TimeRange | undefined {
  return isPlan || kind === "event" ? times.at(-1) : times[0];
}

/** What to search for, and whether the meetings of those days are listed elsewhere. */
interface SearchedQuestion {
  readonly text: string;
  readonly question: Question;
  readonly isBesideMeetings: boolean;
}

/** Searches for what was asked, and without the time in it when nothing is from then. */
async function search(asked: SearchedQuestion, reader: Reader): Promise<string> {
  const { question } = asked;
  const { scoped } = reader;
  const { from, kind, account, skip } = question;
  const accountIds = account === undefined ? undefined : findAccounts(account, reader);
  const find = async (query: string, range: TimeRange | undefined) => {
    const page = { offset: skip, limit: RESULTS };
    const request = { query, from, kind, accountIds, range, page };
    scoped.recordUse(describeSearch(request, account));
    return scoped.search(request);
  };
  const range = pickTime(question, false);
  const always = { fromMs: 0, toMs: Number.MAX_SAFE_INTEGER };
  const { words, allWords } = question;
  const found = await find(words, range ?? (words === "" ? always : undefined));
  const answer = await writeResults(found, asked, reader);
  if (answer !== "" || words === "" || range === undefined) return answer;
  const withAllWords = await find(allWords, undefined);
  const isWhole = withAllWords.notAllWords === undefined && withAllWords.results.length > 0;
  const anyTime = isWhole ? withAllWords : await find(words, undefined);
  const older = await writeResults(anyTime, asked, reader);
  return older && `Nothing from the time you gave, so this is from any time.\n${older}`;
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
  if (question.skip > 0) return search({ text, question, isBesideMeetings: true }, reader);
  const range = pickTime(question, true) ?? { fromMs: nowMs, toMs: nowMs };
  const { events, hasMoreEvents } = reader.scoped.calendar.listEvents(range, {
    offset: 0,
    limit: EVENTS,
  });
  reader.scoped.recordUse(describeList("calendar", events.length));
  const past = { ...question, times: [{ ...range, toMs: Math.min(range.toMs, nowMs) }] };
  const cameIn =
    range.fromMs < nowMs
      ? await search({ text, question: past, isBesideMeetings: true }, reader)
      : "";
  const noMeetings = canReadCalendar(reader)
    ? `No meetings ${describeSpan(range, reader)}.`
    : NO_CALENDAR;
  return joinParts(
    [
      events.length === 0 ? noMeetings : writeEventsByDay(events, reader),
      hasMoreEvents ? `Only the first ${String(EVENTS)} are listed here.` : "",
      cameIn === "" ? "" : `\nMAIL, CHATS AND OTHERS\n${cameIn}`,
    ],
    "\n",
  );
}

/** Finds a chat or a person when the question is nothing more than their name. */
async function findByName(
  { words, times, skip }: Question,
  nowMs: number,
  reader: Reader,
): Promise<string | undefined> {
  if (words === "" || words.includes('"') || times.length > 0 || skip > 0) return undefined;
  return (await openChatCalled(words, reader)) ?? findPerson(words, reader, nowMs);
}

/** Answers one question: a day, a chat or person by name, or else what a search for it finds. */
export async function answerQuestion(
  text: string,
  { question, nowMs }: { readonly question: Question; readonly nowMs: number },
  reader: Reader,
): Promise<string> {
  const { words, from, kind, account, times } = question;
  if ((from ?? kind ?? account) === undefined) {
    if (words === "" && times.length > 0) return describeDays(text, question, nowMs, reader);
    const named = await findByName(question, nowMs, reader);
    if (named !== undefined) return named;
  }
  const found = await search({ text, question, isBesideMeetings: false }, reader);
  const noCalendar = kind === "event" && !canReadCalendar(reader) ? ` ${NO_CALENDAR}` : "";
  return found || `${NOTHING} for ${quote(text)}.${noCalendar}`;
}
