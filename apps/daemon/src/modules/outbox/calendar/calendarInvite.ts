// @effect-diagnostics globalDate:off
import type { MeetingContent } from "../../calendar/store/meetingPayload.ts";

const MAX_LINE_BYTES = 73;

/** One calendar file: who it is from and for, and which version of the event it tells about. */
export interface CalendarInvite {
  readonly method: "REQUEST" | "CANCEL";
  readonly uid: string;
  readonly sequence: number;
  readonly organizer: string;
  readonly people: ReadonlyArray<{ readonly name: string; readonly email: string }>;
  readonly content: MeetingContent;
}

const pad = (value: number) => String(value).padStart(2, "0");

function escapeText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/[,;]/g, (mark) => `\\${mark}`)
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}

/** A name in quotes, in which a quote cannot be written. */
function quoteName(name: string): string {
  return `"${name.replace(/["\u0000-\u001f\u007f]/g, " ").trim()}"`;
}

function toMailto(email: string): string {
  return `mailto:${email.replace(/[%#?&\s<>"]/g, (character) => encodeURIComponent(character))}`;
}

/** Splits a long line as calendar files want it, never inside a character. */
function foldLine(line: string): string {
  let folded = "";
  let bytes = 0;
  for (const character of line) {
    const size = Buffer.byteLength(character);
    if (bytes + size > MAX_LINE_BYTES) {
      folded += "\r\n ";
      bytes = 1;
    }
    folded += character;
    bytes += size;
  }
  return folded;
}

function toUtcStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
}

function toLocalDate(ms: number): string {
  const day = new Date(ms);
  return `${String(day.getFullYear())}${pad(day.getMonth() + 1)}${pad(day.getDate())}`;
}

/** Whole days go as dates, and end on the day after the last one. */
function listTimes({ startAt, endAt, isAllDay }: MeetingContent): Array<string> {
  if (!isAllDay) return [`DTSTART:${toUtcStamp(startAt)}`, `DTEND:${toUtcStamp(endAt)}`];
  const lastDay = new Date(endAt - 1);
  const after = new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1);
  return [
    `DTSTART;VALUE=DATE:${toLocalDate(startAt)}`,
    `DTEND;VALUE=DATE:${toLocalDate(after.getTime())}`,
  ];
}

/** Writes the calendar file that mail apps show as an invite, a change or a cancellation. */
export function writeCalendarInvite(invite: CalendarInvite, nowMs: number): string {
  const { method, content, people, organizer } = invite;
  const isCancelled = method === "CANCEL";
  const reply = isCancelled ? "" : ";PARTSTAT=NEEDS-ACTION;RSVP=TRUE";
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//Airdust//Calendar//EN",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:${escapeText(invite.uid)}`,
    `SEQUENCE:${String(invite.sequence)}`,
    `DTSTAMP:${toUtcStamp(nowMs)}`,
    ...listTimes(content),
    `SUMMARY:${escapeText(content.title)}`,
    ...(content.locationName === "" ? [] : [`LOCATION:${escapeText(content.locationName)}`]),
    ...(content.description === "" ? [] : [`DESCRIPTION:${escapeText(content.description)}`]),
    `ORGANIZER:${toMailto(organizer)}`,
    ...people.map(
      ({ name, email }) =>
        `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT${reply};CN=${quoteName(name || email)}:${toMailto(email)}`,
    ),
    `STATUS:${isCancelled ? "CANCELLED" : "CONFIRMED"}`,
    "TRANSP:OPAQUE",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}
