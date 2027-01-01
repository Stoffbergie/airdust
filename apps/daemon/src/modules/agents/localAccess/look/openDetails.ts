import {
  type Entry,
  type Reader,
  readEntryBody,
  readEntryTexts,
  readEntryText,
  writeCallState,
} from "./entryLines.ts";
import { joinParts, oneLine, writeDay, writeTime } from "./plainLines.ts";
import { type TextPart, writeTextPart } from "./textPart.ts";

/** What else to write about something that is no conversation. */
export interface DetailsRequest {
  readonly shortId: string;
  readonly part?: TextPart;
}

function writeLabelled(label: string, text: string): string {
  return text === "" ? "" : `${label}: ${text}`;
}

function writeWhen(event: Entry, now: string): string {
  const [start, end] = [readEntryText(event, "start"), readEntryText(event, "end")];
  const isAllDay = event["allDay"] === true;
  const lastDay = isAllDay ? readEntryText(event, "lastDay") : end;
  const [startDay, endDay] = [writeDay(start, now), writeDay(lastDay, now)];
  if (isAllDay) {
    return startDay === endDay ? `${startDay}, all day` : `${startDay} to ${endDay}, all day`;
  }
  const until = startDay === endDay ? end.slice(11, 16) : `${endDay} ${end.slice(11, 16)}`;
  return `${startDay} ${start.slice(11, 16)}-${until}`;
}

function writeGuests(event: Entry): ReadonlyArray<string> {
  const guests = event["attendees"] as Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  return Object.entries(guests ?? {}).map(([answer, people]) =>
    writeLabelled(`Guests, ${answer}`, oneLine(people.join(", "))),
  );
}

function writeEvent(event: Entry, { now }: Reader): ReadonlyArray<string> {
  const isCancelled = event["cancelled"] === true;
  const joinUrl = readEntryText(event, "joinUrl");
  const canBeOn = joinUrl !== "" && !isCancelled && event["allDay"] !== true;
  return [
    writeWhen(event, now) + (isCancelled ? " (cancelled)" : ""),
    writeLabelled("Call", canBeOn ? writeCallState(event, now) : ""),
    writeLabelled("Calendar", readEntryText(event, "calendar")),
    writeLabelled("Place", readEntryText(event, "location")),
    writeLabelled("Join", isCancelled ? "" : joinUrl || readEntryText(event, "link")),
    writeLabelled("Organizer", readEntryText(event, "organizer")),
    writeLabelled("Your answer", readEntryText(event, "myResponse")),
    ...writeGuests(event),
  ];
}

function writeReminder(reminder: Entry, { now }: Reader): ReadonlyArray<string> {
  const dueAt = readEntryText(reminder, "dueAt");
  const day = reminder["allDay"] === true ? dueAt.slice(0, 10) : dueAt;
  return [
    reminder["completed"] === true ? "Done" : "Open",
    writeLabelled("Due", day === "" ? "" : writeTime(day, now)),
    writeLabelled("List", readEntryText(reminder, "list")),
    ...readEntryTexts(reminder, "steps"),
  ];
}

function writeDraft(draft: Entry): ReadonlyArray<string> {
  return [
    `Draft, ${readEntryText(draft, "state")}`,
    writeLabelled("To", readEntryTexts(draft, "to").join(", ")),
    writeLabelled("Cc", readEntryTexts(draft, "cc").join(", ")),
    writeLabelled("Answers", readEntryText(draft, "answers")),
  ];
}

function writeNote(note: Entry, { now }: Reader): ReadonlyArray<string> {
  return [`Changed ${writeTime(readEntryText(note, "updatedAt"), now)}`];
}

const DETAILS = { event: writeEvent, reminder: writeReminder, draft: writeDraft, note: writeNote };

/** Writes an event, note, reminder or draft, with one part of its text. */
export function writeDetails(
  item: Entry,
  { shortId, part }: DetailsRequest,
  reader: Reader,
): string {
  const kind = readEntryText(item, "kind") as keyof typeof DETAILS;
  const text = readEntryBody(item, "text") || readEntryBody(item, "notes");
  const isNext = (part?.offset ?? 0) > 0;
  const written = text === "" ? "" : `  ${writeTextPart(text, shortId, part)}`;
  return joinParts([...(isNext ? [] : DETAILS[kind](item, reader)), written], "\n");
}
