import type { BusyEvent, BusyStretch } from "@airdust/contracts";
import { formatClock, timeOnDay } from "@airdust/shared/inbox/inboxTime";

import type { Clock } from "../../../ui/behaviour/useClock.ts";

const HOUR_MS = 3_600_000;
const SHORTEST_BREAK_MS = HOUR_MS / 2;
const OFFICE_HOURS = { from: 9, until: 17 };
const WIDEST_HOURS = { from: 7, until: 20 };
const HOURS_BETWEEN_LABELS = 2;
const NOT_ACCEPTED = "not accepted yet";
const STATUS_WORDS: Readonly<Record<BusyEvent["status"], string>> = {
  busy: "Busy",
  maybe: "Not accepted yet",
  away: "Away",
};

/** A part of the bar, from 0 at its left to 1 at its right. */
interface BarPart {
  readonly from: number;
  readonly until: number;
}

/** A part of the bar that is taken, with what takes it. */
interface TakenPart extends BarPart {
  readonly events: ReadonlyArray<DayEvent>;
}

interface DayEvent {
  readonly times: string;
  readonly title: string;
}

/** The day of someone as a bar, and in one line when they can be planned with. */
export interface PersonDay {
  readonly taken: ReadonlyArray<TakenPart>;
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
function findShownHours(busy: ReadonlyArray<BusyStretch>, { nowMs, useUtc }: Clock) {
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
function describeFree(busy: ReadonlyArray<BusyStretch>, { nowMs, useUtc }: Clock): string {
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

/** Says from when until when something is. What began before or ends after today has no time there. */
function describeTimes(
  { startAt, endAt }: Pick<BusyEvent, "startAt" | "endAt">,
  { nowMs, useUtc }: Clock,
): string {
  const startsToday = startAt > timeOnDay(nowMs, {}, useUtc);
  const endsToday = endAt < timeOnDay(nowMs, { dayOffset: 1 }, useUtc);
  if (!startsToday && !endsToday) return "All day";
  const from = startsToday ? formatClock(startAt, useUtc) : "Start of the day";
  const until = endsToday ? formatClock(endAt, useUtc) : "the end of the day";
  return `${from} to ${until}`;
}

/** Names an event, or says what kind it is when only its times are shared. */
function describeEvent(event: BusyEvent, clock: Clock): DayEvent {
  const times = describeTimes(event, clock);
  const { title, status } = event;
  if (title === undefined) return { times, title: STATUS_WORDS[status] };
  return { times, title: status === "maybe" ? `${title}, ${NOT_ACCEPTED}` : title };
}

/** Two events at once that share only their times say the same, so one of them is enough. */
function describeEvents(events: ReadonlyArray<BusyEvent>, clock: Clock): ReadonlyArray<DayEvent> {
  const described = events.map((event) => describeEvent(event, clock));
  const isSame = (one: DayEvent, other: DayEvent) =>
    one.times === other.times && one.title === other.title;
  return described.filter(
    (event, index) => described.findIndex((one) => isSame(one, event)) === index,
  );
}

/** Says when someone is busy today, and with what. */
function describeBusy(events: ReadonlyArray<DayEvent>): string {
  if (events.length === 0) return "Not busy today";
  return `Today: ${events.map(({ times, title }) => `${times}, ${title}`).join("; ")}`;
}

/** Draws up the day of someone from when they are busy. */
export function describePersonDay(busy: ReadonlyArray<BusyStretch>, clock: Clock): PersonDay {
  const { from, until } = findShownHours(busy, clock);
  const fromMs = timeOnDay(clock.nowMs, { hour: from }, clock.useUtc);
  const untilMs = timeOnDay(clock.nowMs, { hour: until }, clock.useUtc);
  const toPart = (ms: number) => keepBetween((ms - fromMs) / (untilMs - fromMs), 0, 1);
  const labelCount = Math.floor((until - from) / HOURS_BETWEEN_LABELS) + 1;
  const isNowShown = clock.nowMs >= fromMs && clock.nowMs <= untilMs;
  return {
    taken: busy
      .map(({ startAt, endAt, events }) => ({
        from: toPart(startAt),
        until: toPart(endAt),
        events: describeEvents(events, clock),
      }))
      .filter((part) => part.until > part.from),
    now: isNowShown ? toPart(clock.nowMs) : undefined,
    labels: Array.from({ length: labelCount }, (_, index) => {
      const hour = from + index * HOURS_BETWEEN_LABELS;
      const ms = timeOnDay(clock.nowMs, { hour }, clock.useUtc);
      return { text: formatClock(ms, clock.useUtc), at: toPart(ms) };
    }),
    summary: describeFree(busy, clock),
    spoken: describeBusy(busy.flatMap(({ events }) => describeEvents(events, clock))),
  };
}
