// @effect-diagnostics globalDate:off
import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

import { formatLocalGmtOffset, parseDateKey, toDateKey } from "./calendarDates.ts";
import { isRepeatedWallTime, toInstant } from "./dayTime.ts";
import { formatHourOfDay } from "./meetingTimes.ts";
import type { Clock } from "./useClock.ts";
import type { RsvpHorizonView } from "./workspaceTypes.ts";

const DAY_MS = 86_400_000;
const MINUTES_PER_DAY = 1_440;

type MeetingAsk = NonNullable<RsvpHorizonView["ask"]>;
type LaneBlock = RsvpHorizonView["laneBlocks"][number];

/** The name to call the organiser by. */
export function nameOrganizer({ organizerName, organizerEmail }: RsvpHorizonView): string {
  const fullName = organizerName ?? organizerEmail ?? "";
  const [lastName = "", firstNames = lastName] = fullName.split(",");
  return firstNames.trim().split(/[\s@]/)[0] ?? fullName;
}

/** What a question goes out as. */
export const ROUTE_NAMES = {
  mail: "Mail",
  teams: "Teams message",
  slack: "Slack message",
} as const;

/** What a question says about time, as the person reads it. */
export interface QuestionWords {
  readonly askedTime: string;
  readonly meetingTime: string;
  readonly day: string;
  /** Whose clock the times are on. */
  readonly clock: string;
}

/** The moment that an hour of the day stands for, on the day of the meeting. */
export function toStartAt(meeting: RsvpHorizonView, hour: number, clock: Clock): number {
  return toInstant(
    { dateKey: toDateKey(meeting.startAt, clock.useUtc), minutes: Math.round(hour * 60) },
    clock,
  );
}

/** Names a day by its date, never as `Tomorrow`, as it can be read on another day. */
function nameDay(startAt: number, useUtc: boolean): string {
  return formatDayLabel(startAt, startAt - 3 * DAY_MS, useUtc);
}

function formatOffsetAt(ms: number): string {
  const offset = -new Date(ms).getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const minutes = Math.abs(offset);
  const hours = String(Math.floor(minutes / 60));
  const rem = minutes % 60;
  return `GMT${sign}${hours}${rem === 0 ? "" : `:${String(rem).padStart(2, "0")}`}`;
}

/** Says whose clock a time is on, as `Amsterdam time`, for a reader who may be somewhere else. */
function nameClock(startAt: number, useUtc: boolean): string {
  const [region = "", ...places] = Intl.DateTimeFormat().resolvedOptions().timeZone.split("/");
  const city = places.at(-1)?.replaceAll("_", " ");
  if (!useUtc && region !== "Etc" && city !== undefined) {
    return isRepeatedWallTime(startAt, useUtc)
      ? `${city} time, ${formatOffsetAt(startAt)}`
      : `${city} time`;
  }
  return formatLocalGmtOffset(toDateKey(startAt, useUtc), useUtc);
}

/** The time a question asks for, with its day when that is not the day of the meeting by now. */
export function nameAskedTime(ask: MeetingAsk, meeting: RsvpHorizonView, useUtc: boolean): string {
  const time = formatClock(ask.startAt, useUtc);
  if (toDateKey(ask.startAt, useUtc) === toDateKey(meeting.startAt, useUtc)) return time;
  return `${nameDay(ask.startAt, useUtc)}, ${time}`;
}

/** Names the times that a question to move a meeting is about. */
export function nameTimes(
  { startAt }: RsvpHorizonView,
  hours: { readonly from: number; readonly to: number; readonly askedStartAt?: number },
  useUtc: boolean,
): QuestionWords {
  const moment = hours.askedStartAt ?? startAt;
  return {
    askedTime: formatHourOfDay(hours.to),
    meetingTime: formatHourOfDay(hours.from),
    day: nameDay(startAt, useUtc),
    clock: nameClock(moment, useUtc),
  };
}

function writeTimes({ askedTime, meetingTime }: QuestionWords): string {
  return `${askedTime} instead of ${meetingTime}`;
}

function writeTimedClock(words: QuestionWords): string {
  return `${writeTimes(words)} (${words.clock})`;
}

function writeSchedule(words: QuestionWords): string {
  return `on ${words.day} to ${writeTimedClock(words)}`;
}

/** Writes the question that the person can change before it goes out. */
export function writeQuestion(meeting: RsvpHorizonView, words: QuestionWords): string {
  return `Hi ${nameOrganizer(meeting)}, could we move ${meeting.title} ${writeSchedule(words)}? That works better for me.`;
}

/** Puts the new times, day and zone in a question where they still stand as filled in. */
export function rewriteTimes(text: string, from: QuestionWords, to: QuestionWords): string {
  const pairs: ReadonlyArray<readonly [string, string]> = [
    [writeSchedule(from), writeSchedule(to)],
    [writeTimedClock(from), writeTimedClock(to)],
    [writeTimes(from), writeTimes(to)],
  ];
  for (const [before, after] of pairs) {
    if (text.includes(before)) return text.replace(before, () => after);
  }
  return text;
}

/** Removes the parts Airdust filled in, leaving only the person's own words. */
export function stripGeneratedWords(
  text: string,
  suggestedText: string,
  words: QuestionWords,
): string {
  const clauseStart = suggestedText.indexOf("could we move ");
  const schedule = writeSchedule(words);
  const scheduleStart = clauseStart >= 0 ? suggestedText.indexOf(schedule, clauseStart) : -1;
  const clause =
    scheduleStart >= 0
      ? suggestedText.slice(clauseStart, scheduleStart + schedule.length)
      : undefined;
  const parts = [
    suggestedText,
    ...(clause === undefined ? [] : [clause]),
    schedule,
    writeTimedClock(words),
    writeTimes(words),
  ];
  for (const generated of parts) {
    if (text.includes(generated)) return text.replace(generated, "");
  }
  return text;
}

function toUtcMidnight(dateKey: string): number {
  const { year, monthIndex, day } = parseDateKey(dateKey);
  return Date.UTC(year, monthIndex, day);
}

/** The hour on the day of the meeting that a moment falls on. The reverse of `toStartAt`. */
export function toHour(meeting: RsvpHorizonView, startAt: number, useUtc: boolean): number {
  const meetingDay = toDateKey(meeting.startAt, useUtc);
  const pickDay = toDateKey(startAt, useUtc);
  const dayDiff = Math.round((toUtcMidnight(pickDay) - toUtcMidnight(meetingDay)) / DAY_MS);
  const date = new Date(startAt);
  const minutes = useUtc
    ? date.getUTCHours() * 60 + date.getUTCMinutes()
    : date.getHours() * 60 + date.getMinutes();
  return (dayDiff * MINUTES_PER_DAY + minutes) / 60;
}

/** How long a meeting takes, also past midnight, where the strip of its day ends. */
export function measureMinutes({ startAt, endAt }: RsvpHorizonView): number {
  return Math.round((endAt - startAt) / 60_000);
}

/** Whether a question has not left yet, so it must be taken back before another one is asked. */
export function isAskOpen(ask: MeetingAsk | undefined): boolean {
  const state = ask?.state;
  return state === "waiting" || state === "sending" || state === "held";
}

/** Whether a question is with the organiser or on its way there. */
export function isAskUnderWay({ state }: MeetingAsk): boolean {
  return state === "waiting" || state === "sending" || state === "sent";
}

/** Says what became of a question, and never that it arrived before it did. */
export function describeAsk(
  state: MeetingAsk["state"],
  {
    name,
    time,
    allowSend,
  }: { readonly name: string; readonly time: string; readonly allowSend: boolean },
): string {
  if (state === "sent") return `Asked ${name} for ${time}`;
  if (state === "held" && !allowSend) return `Not sent to ${name}, sending is off`;
  if (state === "failed" || state === "held") return `Your question to ${name} was not sent`;
  if (state === "uncertain") return `Your question to ${name} may not have arrived`;
  return `Asking ${name} for ${time}`;
}

/** The wall-clock hour when a meeting would end if it started at `startHour`. */
export function toEndHour(meeting: RsvpHorizonView, startHour: number, clock: Clock): number {
  const startAt = toStartAt(meeting, startHour, clock);
  return toHour(meeting, startAt + (meeting.endAt - meeting.startAt), clock.useUtc);
}

/** The first event a meeting would run into at another time of the day. */
export function findClashAt(
  meeting: RsvpHorizonView,
  startHour: number,
  clock: Clock,
): RsvpHorizonView["clash"] {
  const startAt = toStartAt(meeting, startHour, clock);
  const endAt = startAt + (meeting.endAt - meeting.startAt);
  const startOf = (block: LaneBlock) => toStartAt(meeting, block.startHour, clock);
  const endOf = (block: LaneBlock) => startOf(block) + block.durationMinutes * 60_000;
  const [other] = meeting.laneBlocks
    .filter((block) => !block.isTarget && startOf(block) < endAt && endOf(block) > startAt)
    .toSorted((a, b) => a.startHour - b.startHour);
  if (other === undefined) return undefined;
  const sharedMinutes = Math.round(
    (Math.min(endAt, endOf(other)) - Math.max(startAt, startOf(other))) / 60_000,
  );
  const { title, accountId, calendarId, owningAccounts } = other;
  return {
    title,
    accountId,
    calendarId,
    owningAccounts,
    startHour: other.startHour,
    minutes: sharedMinutes,
  };
}
