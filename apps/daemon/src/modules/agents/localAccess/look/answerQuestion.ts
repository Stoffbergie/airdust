import type { TimeRange } from "../../../search/searchTimeWords.ts";
import { formatLocalIso } from "../../scoped/ScopedItem.ts";
import { ArgumentError } from "../callArguments.ts";
import { describeList } from "../describeUse.ts";
import { findClosestName, suggestPerson } from "./closestName.ts";
import type { Reader } from "./entryLines.ts";
import { canReadCalendar, NO_CALENDAR, writeEventsByDay } from "./eventLines.ts";
import { findByName } from "./findByName.ts";
import { writeFreeTimes } from "./freeTime.ts";
import { ALL_KINDS, describeMissing, WRITTEN_KINDS } from "./missingLines.ts";
import { joinParts, quote, writeDay } from "./plainLines.ts";
import type { Question } from "./question.ts";
import { findAccounts, isToSomeone, pickTime, search, searchWhoWrote } from "./searchQuestion.ts";
import { type Answer, writeInState } from "./stateLines.ts";

const EVENTS = 40;
/** The last moment a date can have. */
const LAST_MS = 8_640_000_000_000_000 - 86_400_000;
const NOTHING = "Nothing found";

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

/** Finds what is in a state, what is asked for by its name, or else what a search finds. */
async function findAnswer(
  text: string,
  { question, nowMs }: { readonly question: Question; readonly nowMs: number },
  reader: Reader,
): Promise<Answer> {
  const { account, state } = question;
  const accountIds = account === undefined ? undefined : findAccounts(account, reader);
  if (state !== undefined) {
    return writeInState(text, { question, state, accountIds, nowMs }, reader);
  }
  const plain = await answerPlainly(text, { question, nowMs }, reader);
  if (plain !== undefined && plain !== "") return { text: plain, isFound: true };
  const searched = { text, question, isBesideMeetings: false, nowMs };
  const found = plain ?? (await searchWhoWrote(searched, reader));
  if (found !== "") {
    const suggestion = suggestPerson(searched, reader);
    return { text: joinParts([suggestion, found], "\n"), isFound: true };
  }
  const missing = describeMissing({ kinds: listLookedFor(question), accountIds }, reader);
  return { text: joinParts([`${NOTHING} for ${quote(text)}.`, missing], " "), isFound: false };
}

/**
 * Answers one question: a day, a chat or person by name, or else what a search for it finds. When
 * that is nothing because of a misspelt name, it is asked again with the name that was meant.
 */
export async function answerQuestion(
  text: string,
  { question, nowMs }: { readonly question: Question; readonly nowMs: number },
  reader: Reader,
): Promise<string> {
  const { freeFor } = question;
  if (freeFor !== undefined) return findFreeTimes(question, { minutes: freeFor, nowMs }, reader);
  const found = await findAnswer(text, { question, nowMs }, reader);
  if (found.isFound || question.skip > 0) return found.text;
  const closest = findClosestName({ text, question, nowMs }, reader);
  if (closest?.meant === undefined) return joinParts([found.text, closest?.note], " ");
  const { meant } = closest;
  const answer = await findAnswer(meant.text, { question: meant.question, nowMs }, reader);
  return `${closest.note}\n${answer.text}`;
}
