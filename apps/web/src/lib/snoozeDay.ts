import { formatDayLabel } from "@airdust/shared/inboxTime";

import { findEventColor, type ShownCalendars } from "./calendarColors.ts";
import { formatDayName } from "./calendarDates.ts";
import { type DayBlock, findBlockAt, findFreeFrom, listDayBlocks } from "./dayBlocks.ts";
import { type DayTime, formatMinutes, isPast, MINUTES_PER_DAY } from "./dayTime.ts";
import type { Clock } from "./useClock.ts";
import type { MonthEvents } from "./useSnoozeData.ts";

/** What both snooze screens know: the time, the calendars, and which events to load again. */
export interface SnoozeSurroundings {
  readonly clock: Clock;
  readonly now: DayTime;
  readonly revision: number;
  readonly calendars: ShownCalendars;
}

/** One line about a time, in the parts the clash line takes. */
interface TimeStatus {
  readonly color?: string;
  readonly label?: string;
  readonly name?: string;
  readonly detail?: string;
}

const QUIET_COLOR = "var(--ink-muted)";

export function describeMoment({ dateKey, minutes }: DayTime, now: DayTime): string {
  return `${formatDayName(dateKey, now.dateKey)} ${formatMinutes(minutes)}`;
}

/** The day of a chosen time: what is planned on it, and what to say about the time. */
export function readSnoozeDay(moment: DayTime, events: MonthEvents, around: SnoozeSurroundings) {
  const { clock, calendars } = around;
  const isKnown = typeof events !== "string";
  const blocks = isKnown ? listDayBlocks(events, moment.dateKey) : [];
  const status = findStatusBeforeCalendar(moment, events, clock);
  const clash = status === undefined ? findBlockAt(blocks, moment.minutes) : undefined;
  return {
    blocks,
    clash,
    bars: blocks.map(({ event, from, until }) => ({
      id: event.id,
      title: event.title,
      from,
      until,
      color: findEventColor(event, calendars),
    })),
    /** Set when nothing can be said about the calendar at that time. */
    status,
    freeFrom: clash === undefined ? undefined : findFreeFrom(blocks, moment.minutes),
  };
}

function findStatusBeforeCalendar(
  moment: DayTime,
  events: MonthEvents,
  clock: Clock,
): TimeStatus | undefined {
  if (isPast(moment, clock)) return { color: QUIET_COLOR, label: "Already past" };
  if (events === "loading") return { color: "transparent", label: "" };
  if (events === "failed") return { color: QUIET_COLOR, label: "Your calendar did not load" };
  return undefined;
}

function describeEnd({ event, until }: DayBlock, { nowMs, useUtc }: Clock): string {
  if (until < MINUTES_PER_DAY) return `runs until ${formatMinutes(until)}`;
  return `runs until ${formatDayLabel(event.endAt, nowMs, useUtc)}`;
}

/** Says how long the time stays free, or what is still running then. */
export function describeTimeOnDay(
  minutes: number,
  day: ReturnType<typeof readSnoozeDay>,
  { calendars, clock }: SnoozeSurroundings,
): TimeStatus {
  if (day.status !== undefined) return day.status;
  if (day.clash !== undefined) {
    return {
      color: findEventColor(day.clash.event, calendars),
      name: day.clash.event.title,
      detail: describeEnd(day.clash, clock),
    };
  }
  const next = day.blocks.find((block) => block.from > minutes);
  if (next === undefined) return { label: "Free for the rest of the day" };
  return { label: "Free until", name: next.event.title, detail: `at ${formatMinutes(next.from)}` };
}
