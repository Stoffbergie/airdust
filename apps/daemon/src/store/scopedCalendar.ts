// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { CalendarRowSql } from "./CalendarQueries.ts";
import { DAY_MS } from "./queryRows.ts";
import {
  describeTimes,
  listAsked,
  listScopedEvents,
  readEvents,
  type ScopedEventList,
} from "./ScopedEvents.ts";
import { formatLocalIso } from "./ScopedItem.ts";
import type { Page } from "./scopedPages.ts";
import type { TimeRange } from "./searchTimeWords.ts";

/** When the owner is busy, by day, as `09:00-10:30`. */
export interface BusyDays {
  readonly busy: Readonly<Record<string, ReadonlyArray<string>>>;
  /** Times with a meeting they did not accept yet, or only maybe go to. */
  readonly maybe: Readonly<Record<string, ReadonlyArray<string>>>;
  /** What takes a day or longer, which can leave time in between. */
  readonly wholeDays: ReadonlyArray<{
    readonly title: string;
    readonly start: string;
    readonly end: string;
  }>;
}

/** Joins times that overlap or follow each other. They have to be sorted by their start. */
function joinTimes(times: ReadonlyArray<TimeRange>): ReadonlyArray<TimeRange> {
  const joined: Array<TimeRange> = [];
  for (const time of times) {
    const last = joined.at(-1);
    if (last === undefined || time.fromMs > last.toMs) joined.push(time);
    else joined[joined.length - 1] = { ...last, toMs: Math.max(last.toMs, time.toMs) };
  }
  return joined;
}

/** Splits a time at every midnight in it, so that each day says all of its own hours. */
function splitByDay({ fromMs, toMs }: TimeRange): ReadonlyArray<TimeRange> {
  const nextDay = new Date(fromMs).setHours(24, 0, 0, 0);
  if (toMs <= nextDay) return [{ fromMs, toMs }];
  return [{ fromMs, toMs: nextDay }, ...splitByDay({ fromMs: nextDay, toMs })];
}

const writeHour = (timestampMs: number) => formatLocalIso(timestampMs).slice(11, 16);

function writeByDay(
  times: ReadonlyArray<TimeRange>,
): Readonly<Record<string, ReadonlyArray<string>>> {
  const written = joinTimes(times)
    .flatMap(splitByDay)
    .map(({ fromMs, toMs }) => {
      const end = writeHour(toMs);
      const hours = `${writeHour(fromMs)}-${end === "00:00" ? "24:00" : end}`;
      return { day: formatLocalIso(fromMs).slice(0, 10), hours };
    });
  const byDay = Map.groupBy(written, ({ day }) => day);
  return Object.fromEntries(
    [...byDay].map(([day, entries]) => [day, entries.map(({ hours }) => hours)]),
  );
}

const toTime = (row: CalendarRowSql): TimeRange => ({ fromMs: row.start_at, toMs: row.end_at });

/** Says when the owner is busy in a time range, in the allowed calendars, without what it is. */
function listScopedBusyTimes(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  range: TimeRange,
): BusyDays {
  const rows = readEvents(db, accountIds, range).filter(
    (row) => row.is_cancelled !== 1 && row.rsvp_status !== "declined",
  );
  const isCertain = (row: CalendarRowSql) =>
    row.rsvp_status === "accepted" || listAsked(row).length === 0;
  const isLong = (row: CalendarRowSql) =>
    row.is_all_day === 1 || row.end_at - row.start_at >= DAY_MS;
  const timed = rows.filter((row) => !isLong(row) && row.end_at > row.start_at);
  const wholeDays = rows.filter(isLong).map((row) => ({
    title: row.title,
    ...describeTimes(row),
  }));
  return {
    busy: writeByDay(timed.filter(isCertain).map(toTime)),
    maybe: writeByDay(timed.filter((row) => !isCertain(row)).map(toTime)),
    wholeDays: [...new Map(wholeDays.map((day) => [JSON.stringify(day), day])).values()],
  };
}

/** The calendars a connection may read. */
export interface ScopedCalendar {
  listEvents(range: TimeRange, page: Page): ScopedEventList;
  listBusyTimes(range: TimeRange): BusyDays;
}

/** Opens the calendars of the allowed accounts. */
export function openScopedCalendar(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
): ScopedCalendar {
  return {
    listEvents: (range, page) => listScopedEvents(db, accountIds, { range, page }),
    listBusyTimes: (range) => listScopedBusyTimes(db, accountIds, range),
  };
}
