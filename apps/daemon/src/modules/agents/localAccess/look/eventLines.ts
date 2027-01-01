// @effect-diagnostics globalDate:off
import { type Entry, type Reader, readEntryText, writeMeeting } from "./entryLines.ts";
import { writeDay } from "./plainLines.ts";

/** Says that no meetings is not what an empty list means here. */
export const NO_CALENDAR = "No calendar can be read here, so meetings are not known.";

/** Whether there is a calendar to read. */
export function canReadCalendar({ scoped, now }: Reader): boolean {
  const nowMs = Date.parse(now);
  return scoped.calendar.listBusyTimes({ fromMs: nowMs, toMs: nowMs + 1 }) !== undefined;
}

/** Writes an event with the day it is on. */
export function writeEventLine(event: Entry, reader: Reader): string {
  const [id = "", ...rest] = writeMeeting(event, reader, readEntryText(event, "start")).split(" ");
  return `${id} ${writeDay(readEntryText(event, "start"), reader.now)} ${rest.join(" ")}`;
}

/** Writes events under the day they start on. */
export function writeEventsByDay(events: ReadonlyArray<Entry>, reader: Reader): string {
  const dayOf = (event: Entry | undefined) =>
    event === undefined ? "" : writeDay(readEntryText(event, "start"), reader.now);
  return events
    .flatMap((event, index) => {
      const line = writeMeeting(event, reader, readEntryText(event, "start"));
      return dayOf(event) === dayOf(events[index - 1]) ? [line] : [dayOf(event), line];
    })
    .join("\n");
}
