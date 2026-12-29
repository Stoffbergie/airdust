import type { ScopedDb } from "../../store/ScopedDb.ts";
import { joinParts, oneLine, quote, writeTime } from "./plainLines.ts";

/** The kinds whose short ids start with another letter than their own name. */
const KIND_NAMES: Partial<Record<string, string>> = { channel: "chat", calendar: "event" };

/** Something to write a line about, as `ScopedDb` describes it. */
export type Entry = Readonly<Record<string, unknown>>;

/** Who the lines are for, and when that is. */
export interface Reader {
  readonly scoped: ScopedDb;
  /** The time now, in the form of all other times. */
  readonly now: string;
}

/** Reads a text of an entry in one line, which is empty when it has none. */
export function readEntryText(entry: Entry, key: string): string {
  const value = entry[key];
  return typeof value === "string" ? oneLine(value) : "";
}

function withNotes(line: string, notes: ReadonlyArray<string>): string {
  const note = joinParts(notes);
  return note === "" ? line : `${line} (${note})`;
}

/** Writes who wrote where and when, then what: `m4 Ann, ann@work.co, 09:12: Budget "Can you"`. */
export function writeEntry(entry: Entry, { scoped, now }: Reader): string {
  const [from, title] = [readEntryText(entry, "from"), readEntryText(entry, "title")];
  const isChat = entry["kind"] === "channel";
  const isInChannel = isChat && title !== "" && title !== from;
  const account = scoped.accounts.find(({ id }) => id === entry["accountId"])?.name;
  const time = writeTime(readEntryText(entry, "at"), now);
  const source = joinParts([isInChannel ? `${from} in ${title}` : from, account, time]);
  const text = joinParts([isChat ? "" : title, quote(readEntryText(entry, "snippet"))], " ");
  const kind = KIND_NAMES[readEntryText(entry, "kind")] ?? readEntryText(entry, "kind");
  const answeredBy = entry["alreadyAnsweredBy"];
  const dueAt = readEntryText(entry, "dueAt");
  const id = scoped.shortenId(kind, readEntryText(entry, "id"));
  return withNotes(joinParts([`${id} ${source}`, text], ": "), [
    readEntryText(entry, "why"),
    dueAt === "" ? "" : `due ${writeTime(dueAt, now)}`,
    entry["flagged"] === true ? "flagged" : "",
    Array.isArray(answeredBy) ? `already answered by ${oneLine(answeredBy.join(", "))}` : "",
  ]);
}

/** Writes when a meeting is and what it is called, with what is out of the ordinary about it. */
export function writeMeeting(event: Entry, { scoped, now }: Reader): string {
  const [start, end] = [readEntryText(event, "start"), readEntryText(event, "end")];
  const isAllDay = event["allDay"] === true;
  const time = isAllDay ? "all day" : `${start.slice(11, 16)}-${end.slice(11, 16)}`;
  const answer = readEntryText(event, "myResponse");
  const id = scoped.shortenId("event", readEntryText(event, "id"));
  return withNotes(`${id} ${time} ${readEntryText(event, "title")}`, [
    !isAllDay && start <= now ? "should be on now" : "",
    event["cancelled"] === true ? "cancelled" : "",
    answer === "" || answer === "accepted" ? "" : `your answer: ${answer}`,
    event["joinUrl"] === undefined ? readEntryText(event, "location") : "online",
  ]);
}
