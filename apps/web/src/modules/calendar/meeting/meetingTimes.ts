import type { MeetingNowView } from "@airdust/contracts";
import { formatClock, formatDayLabel, timeOnDay } from "@airdust/shared/inbox/inboxTime";

import type { Clock } from "../../../ui/behaviour/useClock.ts";
import type { RsvpHorizonView } from "../../../workspace/workspaceTypes.ts";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const SOON_MS = 10 * MINUTE_MS;

export type MeetingPhase = "ahead" | "soon" | "running" | "over";

type MeetingSpan = Pick<RsvpHorizonView, "startAt" | "endAt">;

/** Where a meeting is by its planned times, or by its call once that began or ended. */
export function findMeetingPhase(
  { startAt, endAt }: MeetingSpan,
  nowMs: number,
  call?: MeetingNowView["call"],
): MeetingPhase {
  if (call?.startedAt !== undefined) return "running";
  if (call?.endedAt !== undefined || nowMs >= endAt) return "over";
  if (nowMs >= startAt) return "running";
  return startAt - nowMs <= SOON_MS ? "soon" : "ahead";
}

function spell(count: number, unit: string): string {
  return `${String(count)} ${unit}${count === 1 ? "" : "s"}`;
}

function spellMinutes(minutes: number): string {
  if (minutes < 60) return spell(minutes, "minute");
  const hours = spell(Math.floor(minutes / 60), "hour");
  return minutes % 60 === 0 ? hours : `${hours} ${spell(minutes % 60, "minute")}`;
}

function describeStart(
  { startAt, isAllDay }: Pick<RsvpHorizonView, "startAt" | "isAllDay">,
  { nowMs, useUtc }: Clock,
): string {
  const minutes = Math.ceil((startAt - nowMs) / MINUTE_MS);
  if (!isAllDay && minutes < 120) return `In ${spellMinutes(minutes)}`;
  const midnightsBetween = timeOnDay(startAt, {}, useUtc) - timeOnDay(nowMs, {}, useUtc);
  const days = Math.round(midnightsBetween / DAY_MS);
  if (days === 0) return `In ${spell(Math.round(minutes / 60), "hour")}`;
  return days === 1 ? "Tomorrow" : `In ${spell(days, "day")}`;
}

/** Counts minutes the way a clock does, as the time now is also a whole minute. */
export function countMinutes(fromMs: number, toMs: number): number {
  return Math.max(0, Math.floor(toMs / MINUTE_MS) - Math.floor(fromMs / MINUTE_MS));
}

/** Says when the call of a meeting began next to when it was planned, with the day if not today. */
export function describeRealStart(
  { startAt, timeRange }: Pick<RsvpHorizonView, "startAt" | "timeRange">,
  { nowMs, useUtc }: Clock,
  call: MeetingNowView["call"],
): string | undefined {
  if (call?.startedAt === undefined) return undefined;
  const day = formatDayLabel(startAt, nowMs, useUtc);
  const planned =
    day === "Today" ? timeRange : `${day.replace("Yesterday", "yesterday")}, ${timeRange}`;
  return `Started ${formatClock(call.startedAt, useUtc)}, planned ${planned}`;
}

/**
 * How far away a meeting is, such as `In 45 minutes` or `Started 3 minutes ago`. Goes by its call
 * when that is known, as in `On for 6 minutes` or `Not started yet`.
 */
export function describeCountdown(
  meeting: MeetingSpan & Pick<RsvpHorizonView, "isAllDay">,
  clock: Clock,
  call?: MeetingNowView["call"],
): string {
  const phase = findMeetingPhase(meeting, clock.nowMs, call);
  if (call?.startedAt !== undefined) {
    const minutesOn = countMinutes(call.startedAt, clock.nowMs);
    return minutesOn === 0 ? "Just started" : `On for ${spellMinutes(minutesOn)}`;
  }
  if (phase === "over") return "This is over";
  if (phase !== "running") return describeStart(meeting, clock);
  if (call !== undefined) return "Not started yet";
  const minutes = Math.floor((clock.nowMs - meeting.startAt) / MINUTE_MS);
  if (meeting.isAllDay || minutes >= DAY_MS / MINUTE_MS) return "Now";
  return minutes === 0 ? "Starting now" : `Started ${spellMinutes(minutes)} ago`;
}

/** Writes an hour of the day such as `10.25` as `10:15`. */
export function formatHourOfDay(hour: number): string {
  const minutes = Math.round(hour * 60);
  const clockHours = String(Math.floor(minutes / 60) % 24).padStart(2, "0");
  return `${clockHours}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Reads the hour a stretch of the day such as `10:15 – 11:00` starts at. */
export function readStartHour(timeRange: string): number {
  const [hour, minutes] = timeRange.slice(0, 5).split(":");
  return Number(hour) + Number(minutes) / 60;
}

/** Says what a meeting runs into, or what that costs once it is too late to move it. */
export function describeClash(
  clash: NonNullable<RsvpHorizonView["clash"]>,
  meeting: { readonly startHour: number; readonly endHour: number },
  phase: MeetingPhase,
): { readonly label?: string; readonly name: string; readonly detail: string } {
  const { title, startHour, minutes } = clash;
  const cutsOffTheEnd =
    startHour > meeting.startHour && startHour + minutes / 60 >= meeting.endHour - 0.01;
  if (phase !== "ahead" && cutsOffTheEnd) {
    return {
      name: title,
      detail: `is at ${formatHourOfDay(startHour)}, so you leave ${String(minutes)} min early`,
    };
  }
  return { label: "Runs into", name: title, detail: `by ${String(minutes)} min` };
}
