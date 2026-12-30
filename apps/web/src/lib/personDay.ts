import type { ChatPersonView } from "@airdust/contracts";
import { formatClock, timeOnDay } from "@airdust/shared/inboxTime";

import type { Clock } from "./useClock.ts";

type Stretch = NonNullable<ChatPersonView["busyToday"]>[number];

const HOUR_MS = 3_600_000;
const SHORTEST_BREAK_MS = HOUR_MS / 2;
const OFFICE_HOURS = { from: 9, until: 17 };
const WIDEST_HOURS = { from: 7, until: 20 };
const HOURS_BETWEEN_LABELS = 2;

/** A part of the bar, from 0 at its left to 1 at its right. */
export interface BarPart {
  readonly from: number;
  readonly until: number;
}

/** The day of someone as a bar, and in one line when they can be planned with. */
export interface PersonDay {
  readonly taken: ReadonlyArray<BarPart>;
  /** Where on the bar it is now. Absent before and after it. */
  readonly now: number | undefined;
  readonly labels: ReadonlyArray<{ readonly text: string; readonly at: number }>;
  readonly summary: string;
  /** When they are busy, for who cannot see the bar. */
  readonly spoken: string;
}

function keepBetween(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

/** The hours the bar shows: those of an office, and more when something is planned around them. */
function findShownHours(busy: ReadonlyArray<Stretch>, { nowMs, useUtc }: Clock) {
  const dayMs = timeOnDay(nowMs, {}, useUtc);
  const parts = busy.filter(({ startAt }) => startAt > dayMs);
  const starts = parts.map(({ startAt }) => Math.floor((startAt - dayMs) / HOUR_MS));
  const ends = parts.map(({ endAt }) => Math.ceil((endAt - dayMs) / HOUR_MS));
  return {
    from: keepBetween(Math.min(...starts), WIDEST_HOURS.from, OFFICE_HOURS.from),
    until: keepBetween(Math.max(...ends), OFFICE_HOURS.until, WIDEST_HOURS.until),
  };
}

/** Says when someone is free next, or for how long they still are. */
function describeFree(busy: ReadonlyArray<Stretch>, { nowMs, useUtc }: Clock): string {
  const clock = (ms: number) => formatClock(ms, useUtc);
  const nextDayMs = timeOnDay(nowMs, { dayOffset: 1 }, useUtc);
  const coming = busy.filter(({ endAt }) => endAt > nowMs);
  const [next] = coming;
  if (next === undefined) return "Nothing more planned today";
  if (next.startAt > nowMs) return `Nothing planned until ${clock(next.startAt)}`;
  const last = coming.findIndex(({ endAt }, index) => {
    const breakUntil = coming[index + 1]?.startAt ?? nextDayMs;
    return breakUntil - endAt >= SHORTEST_BREAK_MS;
  });
  const freeFrom = coming[last]?.endAt;
  if (freeFrom === undefined) return "Busy for the rest of the day";
  const freeUntil = coming[last + 1]?.startAt;
  return freeUntil === undefined
    ? `Free from ${clock(freeFrom)}`
    : `Free from ${clock(freeFrom)} to ${clock(freeUntil)}`;
}

/** Says when someone is busy today. What began before or ends after it has no time there. */
function describeBusy(busy: ReadonlyArray<Stretch>, { nowMs, useUtc }: Clock): string {
  if (busy.length === 0) return "Not busy today";
  const dayMs = timeOnDay(nowMs, {}, useUtc);
  const nextDayMs = timeOnDay(nowMs, { dayOffset: 1 }, useUtc);
  const times = busy.map(({ startAt, endAt }) => {
    const from = startAt > dayMs ? formatClock(startAt, useUtc) : "the start of the day";
    const until = endAt < nextDayMs ? formatClock(endAt, useUtc) : "the end of the day";
    return `${from} to ${until}`;
  });
  return `Busy today: ${times.join(", ")}`;
}

/** Draws up the day of someone from when they are busy. */
export function describePersonDay(busy: ReadonlyArray<Stretch>, clock: Clock): PersonDay {
  const { from, until } = findShownHours(busy, clock);
  const fromMs = timeOnDay(clock.nowMs, { hour: from }, clock.useUtc);
  const untilMs = timeOnDay(clock.nowMs, { hour: until }, clock.useUtc);
  const toPart = (ms: number) => keepBetween((ms - fromMs) / (untilMs - fromMs), 0, 1);
  const labelCount = Math.floor((until - from) / HOURS_BETWEEN_LABELS) + 1;
  const isNowShown = clock.nowMs >= fromMs && clock.nowMs <= untilMs;
  return {
    taken: busy
      .map(({ startAt, endAt }) => ({ from: toPart(startAt), until: toPart(endAt) }))
      .filter((part) => part.until > part.from),
    now: isNowShown ? toPart(clock.nowMs) : undefined,
    labels: Array.from({ length: labelCount }, (_, index) => {
      const hour = from + index * HOURS_BETWEEN_LABELS;
      const ms = timeOnDay(clock.nowMs, { hour }, clock.useUtc);
      return { text: formatClock(ms, clock.useUtc), at: toPart(ms) };
    }),
    summary: describeFree(busy, clock),
    spoken: describeBusy(busy, clock),
  };
}
