import { formatLocalIso } from "../../store/ScopedItem.ts";
import type { ScopedSearchResult } from "../../store/scopedSearch.ts";
import { foldText } from "../../store/searchText.ts";
import type { TimeRange } from "../../store/searchTimeWords.ts";
import { ArgumentError } from "../callArguments.ts";
import { describeList, describeSearch } from "../describeUse.ts";
import { type Entry, type Reader, readEntryText, withNotes, writeEntry } from "./entryLines.ts";
import { canReadCalendar, NO_CALENDAR, writeEventsByDay } from "./eventLines.ts";
import { openOne } from "./openItems.ts";
import { writePerson } from "./personLines.ts";
import { joinParts, oneLine, quote, writeDay, writeTime } from "./plainLines.ts";
import type { Question } from "./question.ts";

const RESULTS = 10;
const FEW = 5;
const EVENTS = 40;
const MOST_CHATS = 100_000;
const NAMES_LENGTH = 500;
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
  const [chat, ...others] = items.filter(
    (one) => one["kind"] !== "direct message" && foldText(readEntryText(one, "name")) === wanted,
  );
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
  if (outcome.found === "nobody") return undefined;
  if (outcome.found === "one") {
    return isCalled(outcome, who) ? writePerson(outcome, reader) : undefined;
  }
  const choices = outcome.choices.filter((one) => isCalled(one, who));
  const [first, ...others] = choices.toSorted((a, b) =>
    readEntryText(b, "lastHeardFrom").localeCompare(readEntryText(a, "lastHeardFrom")),
  );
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

function writeHit(hit: Entry, reader: Reader): string {
  const { scoped, now } = reader;
  const [from = "", ...rest] = readEntryText(hit, "from").split(" · ");
  if (hit["kind"] !== "calendar") return writeEntry({ ...hit, from }, reader);
  const id = scoped.shortenId("event", readEntryText(hit, "id"));
  const time = writeTime(readEntryText(hit, "at"), now);
  return withNotes(`${id} ${time} ${readEntryText(hit, "title")}`, [from, ...rest]);
}

/** Leaves out an event that another calendar has as well. */
function withoutTwins(hits: ReadonlyArray<Entry>): ReadonlyArray<Entry> {
  const keyOf = (hit: Entry) => `${readEntryText(hit, "at")} ${readEntryText(hit, "title")}`;
  return hits.filter(
    (hit, index) =>
      hit["kind"] !== "calendar" ||
      hits.findIndex((one) => one["kind"] === "calendar" && keyOf(one) === keyOf(hit)) === index,
  );
}

function writeFile(file: Entry, { scoped, now }: Reader): string {
  const name = String(file["name"]);
  const id = scoped.shortenId("file", `${readEntryText(file, "id")}\n${name}`);
  const time = writeTime(readEntryText(file, "at"), now);
  return `${id} file ${withNotes(oneLine(name), [readEntryText(file, "from"), time, readEntryText(file, "size")])}`;
}

/** Writes what a search found: the best result in full when there are few, and a line for others. */
async function writeResults(
  found: ScopedSearchResult,
  { text, question }: { readonly text: string; readonly question: Question },
  reader: Reader,
): Promise<string> {
  const { scoped } = reader;
  const isAboutDays = question.words === "" && question.kind === undefined;
  const hits = withoutTwins(found.results).filter(
    (hit) => !isAboutDays || question.from !== undefined || hit["kind"] !== "calendar",
  );
  const files = found.attachments.map((file) => writeFile(file, reader));
  const chats = found.channels.map(
    (chat) =>
      `${scoped.shortenId("chat", readEntryText(chat, "id"))} chat ${readEntryText(chat, "name")}`,
  );
  const isFew = question.words !== "" && question.skip === 0 && hits.length <= FEW;
  const [best] = hits;
  const opened =
    isFew && best !== undefined ? await openOne(readEntryText(best, "id"), reader) : undefined;
  const lines = (opened === undefined ? hits : hits.slice(1)).map((hit) => writeHit(hit, reader));
  const asked = text.replaceAll(/\s*\bskip:\d+/g, "");
  const more = `[more: look ${JSON.stringify(`${asked} skip:${String(question.skip + RESULTS)}`)}]`;
  return joinParts(
    [
      found.notAllWords && `${found.notAllWords}.`,
      opened,
      opened !== undefined && lines.length + files.length > 0 ? "\nAlso found:" : "",
      ...lines,
      ...files,
      ...chats,
      found.nextOffset === undefined ? found.moreNotShown : more,
    ],
    "\n",
  );
}

/** Searches for what was asked, and without the time in it when nothing is from then. */
async function search(text: string, question: Question, reader: Reader): Promise<string> {
  const { scoped } = reader;
  const { from, kind, account, skip } = question;
  const accountIds = account === undefined ? undefined : findAccounts(account, reader);
  const find = async (query: string, range: TimeRange | undefined) => {
    const page = { offset: skip, limit: RESULTS };
    const request = { query, from, kind, accountIds, range, page };
    scoped.recordUse(describeSearch(request, account));
    return writeResults(await scoped.search(request), { text, question }, reader);
  };
  const range = pickTime(question, false);
  const always = { fromMs: 0, toMs: Number.MAX_SAFE_INTEGER };
  const { words, allWords } = question;
  const answer = await find(words, range ?? (words === "" ? always : undefined));
  if (answer !== "" || words === "" || words === allWords) return answer;
  const anyTime = await find(allWords, undefined);
  return anyTime && `Nothing from the time you gave, so this is from any time.\n${anyTime}`;
}

/** Tells what is on in some days, and what came in on them. */
async function describeDays(text: string, question: Question, nowMs: number, reader: Reader) {
  if (question.skip > 0) return search(text, question, reader);
  const range = pickTime(question, true) ?? { fromMs: nowMs, toMs: nowMs };
  const { events, hasMoreEvents } = reader.scoped.calendar.listEvents(range, {
    offset: 0,
    limit: EVENTS,
  });
  reader.scoped.recordUse(describeList("calendar", events.length));
  const past = { ...question, times: [{ ...range, toMs: Math.min(range.toMs, nowMs) }] };
  const cameIn = range.fromMs < nowMs ? await search(text, past, reader) : "";
  const [first, last] = [range.fromMs, range.toMs - 1].map((atMs) =>
    writeDay(formatLocalIso(atMs), reader.now),
  );
  const days = first === last ? `on ${first}` : `from ${first} to ${last}`;
  const noMeetings = canReadCalendar(reader) ? `No meetings ${days}.` : NO_CALENDAR;
  return joinParts(
    [
      events.length === 0 ? noMeetings : writeEventsByDay(events, reader),
      hasMoreEvents ? `Only the first ${String(EVENTS)} are listed here.` : "",
      cameIn === "" ? "" : `\nCAME IN\n${cameIn}`,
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
  return (await search(text, question, reader)) || `${NOTHING} for ${quote(text)}.`;
}
