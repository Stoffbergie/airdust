// @effect-diagnostics globalDate:off
import type { MeetingChangeInput, MeetingPerson, NewMeetingInput } from "@airdust/contracts";
import { findJoinText, removeJoinText } from "@airdust/shared/calendar/calendarLinks";

import { asRecord, asString } from "../../../formats/jsonValue.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "../teamsApi.ts";
import { type TeamsCalendarEvent, toMidnight } from "./teamsCalendar.ts";
import { describeSeries } from "./teamsSeries.ts";

/** A line of underscores with the tags that hold only that line. */
const DIVIDER_RE =
  /(?:<(?:div|span|p)\b[^>]*>(?:\s|&nbsp;|<[^>]+>)*)?_{20,}(?:\s|&nbsp;|<\/[^>]+>)*/gi;

interface TeamsZone {
  readonly name: string;
  readonly isLocal: boolean;
}

const UTC_ZONE: TeamsZone = { name: "Utc", isLocal: false };

/** Asks how Teams calls the time zone of this Mac. Without an answer the times go out in UTC. */
export async function readTeamsZone(
  session: TeamsAuthSession,
  deps?: TeamsApiDeps,
): Promise<TeamsZone> {
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const url = `${session.middleTier}/beta/me/calendarEvents/timeZoneSettingsWithOffset?timezone=${encodeURIComponent(zone)}`;
  try {
    const response = await requestTeams(
      session,
      { operation: "time zone", url, signIn: "people" },
      deps,
    );
    const name = asString(asRecord(asRecord(await response.json())["local"])["timeZone"]);
    return name === "" ? UTC_ZONE : { name, isLocal: true };
  } catch {
    return UTC_ZONE;
  }
}

/**
 * Writes a time as the clock shows it in the zone, with its distance to UTC. Teams reads the clock
 * and the zone name, and the distance says the same.
 */
function toTeamsTime(ms: number, zone: TeamsZone): string {
  const offsetMinutes = zone.isLocal ? -new Date(ms).getTimezoneOffset() : 0;
  const clock = new Date(ms + offsetMinutes * 60_000).toISOString().slice(0, 19);
  const pad = (value: number) => String(Math.trunc(value)).padStart(2, "0");
  const size = Math.abs(offsetMinutes);
  return `${clock}${offsetMinutes < 0 ? "-" : "+"}${pad(size / 60)}:${pad(size % 60)}`;
}

function requireMidnight(ms: number, isFromTeams: boolean): number {
  const midnight = toMidnight(ms);
  if (midnight === undefined || (!isFromTeams && midnight !== ms)) {
    throw new Error("A whole day starts at midnight");
  }
  return midnight;
}

/** Writes when an event is. Teams ends whole days at the midnight after the last one. */
function describeTimes(
  times: { readonly startAt: number; readonly endAt: number; readonly isAllDay: boolean },
  zone: TeamsZone,
  isFromTeams = { start: false, end: false },
) {
  const { startAt, endAt, isAllDay } = times;
  const kind = { eventTimeZone: zone.name, isAllDayEvent: isAllDay };
  if (!isAllDay) {
    return { startTime: toTeamsTime(startAt, zone), endTime: toTeamsTime(endAt, zone), ...kind };
  }
  const isLastSecond = endAt % 60_000 === 59_000;
  const end = isLastSecond ? endAt + 1000 : endAt;
  return {
    startTime: toTeamsTime(requireMidnight(startAt, isFromTeams.start), zone),
    endTime: toTeamsTime(requireMidnight(end, isFromTeams.end), zone),
    ...kind,
  };
}

/** Turns typed notes into the simple HTML that Teams keeps. */
function toNotesHtml(text: string): string {
  const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return escaped.trim() === "" ? "" : `<p>${escaped.trim().replaceAll(/\r?\n/g, "<br>")}</p>`;
}

function toAttendee(person: MeetingPerson) {
  return {
    address: person.email,
    name: person.name || person.email,
    type: person.isRoom === true ? "Resource" : "Required",
    role: "User",
  };
}

export function describeOrganizer(session: TeamsAuthSession) {
  return {
    address: session.upn,
    name: session.displayName,
    mri: session.selfMri,
    type: "Organizer",
    role: "Admin",
  };
}

/** What Teams wants to know to put a new meeting in the calendar and invite everyone. */
export function buildNewEvent(
  session: TeamsAuthSession,
  meeting: NewMeetingInput,
  zone: TeamsZone,
): Record<string, unknown> {
  const notes = toNotesHtml(meeting.description);
  const times = describeTimes(meeting, zone);
  return {
    subject: meeting.title,
    ...times,
    ...describeSeries(meeting.repeats, times.startTime),
    location: meeting.locationName,
    attendees: [describeOrganizer(session), ...meeting.people.map(toAttendee)],
    organizerName: session.displayName,
    organizerAddress: session.upn,
    isOrganizer: true,
    isResponseRequested: true,
    isReminderSet: meeting.reminderMinutes !== null,
    reminderMinutesBeforeStart: meeting.reminderMinutes ?? 0,
    showAs: "Busy",
    isPrivate: false,
    doNotForward: false,
    ...(notes === "" ? {} : { bodyContent: notes, bodyContentType: "HTML" }),
  };
}

/** Asks for another time in words. */
export function describeProposal({ startAt, endAt }: { startAt: number; endAt: number }): string {
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const time = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
  return `Could we do ${day.format(startAt)}, ${time.formatRange(startAt, endAt)}?`;
}

/**
 * Puts new notes above the part of the invite that Teams wrote itself, which stays as it is. Notes
 * that stood below it are part of the new ones.
 */
function replaceNotes(event: Record<string, unknown>, text: string): string {
  const before = asString(event["bodyContent"]);
  const joinText = findJoinText(before, DIVIDER_RE);
  if (joinText !== undefined) {
    return toNotesHtml(removeJoinText(text)) + before.slice(joinText.start, joinText.end);
  }
  const joinUrl = asString(event["skypeTeamsMeetingUrl"]);
  if (joinUrl === "" || text.includes(joinUrl)) return toNotesHtml(text);
  const href = joinUrl.replaceAll("&", "&amp;").replaceAll('"', "%22");
  return `${toNotesHtml(text)}<p><a href="${href}">Join the meeting</a></p>`;
}

const STAYING_TYPES = new Set(["resource", "room"]);

/** Without a list of people everyone stays, besides the rooms that are released. */
function changeAttendees(
  event: Record<string, unknown>,
  { people, releasedRooms = [] }: MeetingChangeInput,
): Array<unknown> {
  const wanted = new Map(people?.map((person) => [person.email.toLowerCase(), person]));
  const released = new Set(releasedRooms.map((email) => email.toLowerCase()));
  const current = Array.isArray(event["attendees"]) ? event["attendees"].map(asRecord) : [];
  const staying = current.filter((attendee) => {
    const address = asString(attendee["address"]).toLowerCase();
    const type = asString(attendee["type"]).toLowerCase();
    const incoming = wanted.get(address);
    if (incoming !== undefined) {
      if (incoming.isRoom === true && !STAYING_TYPES.has(type)) return false;
      wanted.delete(address);
      return true;
    }
    if (type === "organizer") return true;
    return !released.has(address) && (people === undefined || STAYING_TYPES.has(type));
  });
  return [...staying, ...[...wanted.values()].map(toAttendee)];
}

/**
 * Changes only what was asked for in the whole event as Teams holds it. The times always go along
 * with the zone they are written in, because Teams reads the clock and not the distance to UTC.
 */
export function buildChangedEvent(
  event: TeamsCalendarEvent,
  change: MeetingChangeInput,
  zone: TeamsZone,
): Record<string, unknown> {
  const { raw } = event;
  return {
    ...raw,
    ...describeTimes(
      {
        startAt: change.startAt ?? event.startAt,
        endAt: change.endAt ?? event.endAt,
        isAllDay: change.isAllDay ?? raw["isAllDayEvent"] === true,
      },
      zone,
      { start: change.startAt === undefined, end: change.endAt === undefined },
    ),
    ...(change.title === undefined ? {} : { subject: change.title }),
    ...(change.locationName === undefined ? {} : { location: change.locationName }),
    ...(change.description === undefined
      ? {}
      : { bodyContent: replaceNotes(raw, change.description), bodyContentType: "HTML" }),
    ...(change.reminderMinutes === undefined
      ? {}
      : {
          isReminderSet: change.reminderMinutes !== null,
          reminderMinutesBeforeStart: change.reminderMinutes ?? 0,
        }),
    ...((change.people ?? change.releasedRooms) === undefined
      ? {}
      : { attendees: changeAttendees(raw, change) }),
  };
}
