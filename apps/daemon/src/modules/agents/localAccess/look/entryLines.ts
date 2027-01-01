// @effect-diagnostics globalDate:off
import type { ScopedCall } from "../../../calendar/store/meetingCalls.ts";
import type { ScopedDb } from "../../scoped/ScopedDb.ts";
import type { WritingPlace } from "../../scoped/scopedWriting.ts";
import { joinParts, oneLine, quote, writeDay, writeTime } from "./plainLines.ts";

/** The kinds whose short ids start with another letter than their own name. */
const KIND_NAMES: Partial<Record<string, string>> = {
  channel: "chat",
  calendar: "event",
  agent: "draft",
};

/** Something to write a line about, as `ScopedDb` describes it. */
export type Entry = Readonly<Record<string, unknown>>;

/** Who the lines are for, and when that is. */
export interface Reader {
  readonly scoped: ScopedDb;
  /** The time now, in the form of all other times. */
  readonly now: string;
  /** Whether the answer is about one person or chat only, which is often to write to them next. */
  readonly isAboutOne?: boolean;
  /** Whether a search or several questions found that one. */
  readonly isSearch?: boolean;
  /** Collects the persons and chats an answer about several things shows, with their messages. */
  readonly placesShown?: Array<ShownPlace>;
}

/** Somebody the person can write to, and which messages there an answer shows. */
export interface ShownPlace {
  readonly place: WritingPlace;
  readonly shownIds: ReadonlyArray<string>;
}

/** Reads a text of an entry in one line, which is empty when it has none. */
export function readEntryText(entry: Entry, key: string): string {
  const value = entry[key];
  return typeof value === "string" ? oneLine(value) : "";
}

/** Reads what is known of the call of a meeting. */
export function readCall(event: Entry): ScopedCall | undefined {
  return event["call"] as ScopedCall | undefined;
}

/** Gives the id of what an entry is about. Of a chat that is one message, as the entry moves on. */
export function readEntryId(entry: Entry): string {
  return readEntryText(entry, "messageId") || readEntryText(entry, "id");
}

/** Gives the short id that opens what an entry is about. */
export function shortenEntryId(entry: Entry, { scoped }: Reader): string {
  const kind = readEntryText(entry, "kind");
  return scoped.shortenId(KIND_NAMES[kind] ?? kind, readEntryId(entry));
}

/** Reads a text of an entry as it was written, with its line breaks. */
export function readEntryBody(entry: Entry, key: string): string {
  const value = entry[key];
  return typeof value === "string" ? value : "";
}

/** Reads the entries in an entry, such as the messages of a chat. */
export function readEntryList(entry: Entry, key: string): ReadonlyArray<Entry> {
  const value = entry[key];
  return Array.isArray(value) ? value : [];
}

/** Reads a list of texts of an entry, each in one line. */
export function readEntryTexts(entry: Entry, key: string): ReadonlyArray<string> {
  const value = entry[key];
  return Array.isArray(value) ? value.map((text) => oneLine(String(text))) : [];
}

/** Adds notes behind a line, when there are any. */
export function withNotes(line: string, notes: ReadonlyArray<string>): string {
  const note = joinParts(notes);
  return note === "" ? line : `${line} (${note})`;
}

/** Says how many a search found in the same chat, when it is several. */
export function writeFoundTimes({ foundTimes }: Entry): string {
  return foundTimes === undefined ? "" : `${String(foundTimes)} found in this chat`;
}

/** Writes who wrote where and when, then what: `m4 Ann, ann@work.co, 09:12: Budget "Can you"`. */
export function writeEntry(entry: Entry, { scoped, now }: Reader): string {
  const [from, title] = [readEntryText(entry, "from"), readEntryText(entry, "title")];
  const isChat = entry["kind"] === "channel";
  const isInChannel = isChat && title !== "" && title !== from;
  const account = scoped.accounts.find(({ id }) => id === entry["accountId"])?.name ?? "";
  const at = readEntryText(entry, "at");
  const time = writeTime(entry["kind"] === "calendar" ? at.slice(0, 10) : at, now);
  const source = joinParts([isInChannel ? `${from} in ${title}` : from, oneLine(account), time]);
  const text = joinParts([isChat ? "" : title, quote(readEntryText(entry, "snippet"))], " ");
  const answeredBy = readEntryTexts(entry, "alreadyAnsweredBy").join(", ");
  const dueAt = readEntryText(entry, "dueAt");
  const until = readEntryText(entry, "until");
  const id = shortenEntryId(entry, { scoped, now });
  return withNotes(joinParts([`${id} ${source}`, text], ": "), [
    readEntryText(entry, "why"),
    entry["completed"] === true ? "done" : "",
    dueAt === "" ? "" : `due ${writeTime(dueAt, now)}`,
    until === "" ? "" : `put off until ${writeTime(until, now)}`,
    entry["flagged"] === true ? "flagged" : "",
    answeredBy === "" ? "" : `already answered by ${answeredBy}`,
    writeFoundTimes(entry),
  ]);
}

/** Whether one time comes after another, also in the hour that a day has twice. */
export function isLater(time: string, other: string): boolean {
  return Date.parse(time) > Date.parse(other);
}

function writeHours(start: string, end: string, day: string): string {
  const isOnDay = [start, end].every((time) => time.slice(0, 10) === day.slice(0, 10));
  if (isOnDay) return `${start.slice(11, 16)}-${end.slice(11, 16)}`;
  return `${writeTime(start, day)} to ${writeTime(end, day)}`;
}

/** Says whether a meeting is on: by its call when that was seen, or else by its times. */
export function writeCallState(event: Entry, now: string): string {
  const { onSince, endedAt } = readCall(event) ?? {};
  if (onSince !== undefined) return `on since ${writeTime(onSince, now)}`;
  if (endedAt !== undefined) return `ended ${writeTime(endedAt, now)}`;
  const [start, end] = [readEntryText(event, "start"), readEntryText(event, "end")];
  if (isLater(start, now) || !isLater(end, now)) return "";
  return readCall(event) === undefined ? "should be on now" : "nobody has started it yet";
}

/**
 * Writes when a meeting is and what it is called, with what is out of the ordinary about it. Only
 * says what day it is on when that is not the given one.
 */
export function writeMeeting(event: Entry, { scoped, now }: Reader, day = now): string {
  const [start, end] = [readEntryText(event, "start"), readEntryText(event, "end")];
  const isAllDay = event["allDay"] === true;
  const lastDay = readEntryText(event, "lastDay");
  const days = lastDay > start ? `all day until ${writeDay(lastDay, now)}` : "all day";
  const time = isAllDay ? days : writeHours(start, end, day);
  const isCancelled = event["cancelled"] === true;
  const answer = readEntryText(event, "myResponse");
  const id = scoped.shortenId("event", readEntryText(event, "id"));
  return withNotes(`${id} ${time} ${readEntryText(event, "title")}`, [
    isAllDay || isCancelled ? "" : writeCallState(event, now),
    isCancelled ? "cancelled" : "",
    answer === "" || answer === "accepted" ? "" : `your answer: ${answer}`,
    event["joinUrl"] === undefined ? readEntryText(event, "location") : "online",
  ]);
}
