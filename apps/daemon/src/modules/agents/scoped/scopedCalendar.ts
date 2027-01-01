// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import { toComparedTitle } from "@airdust/shared/calendar/calendarLayout";

import { DAY_MS } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { CalendarRowSql } from "../../calendar/store/CalendarQueries.ts";
import {
  type ChangeableEvent,
  findChangeableEvent,
  type UnchangeableReason,
} from "../../calendar/store/changeableEvent.ts";
import type { TimeRange } from "../../search/searchTimeWords.ts";
import { findKeptInviteRoute, type InviteRoute } from "../store/drafts/draftEvent.ts";
import {
  describeLastDay,
  describeTimes,
  findReadableEvent,
  foldCalendars,
  hasReadableCalendar,
  listAsked,
  listScopedEvents,
  readEvents,
  type ScopedEventList,
} from "./ScopedEvents.ts";
import { formatLocalIso } from "./ScopedItem.ts";
import type { Page } from "./scopedPages.ts";

/** When the owner is busy, by day, as `09:00-10:30`. */
export interface BusyDays {
  readonly busy: Readonly<Record<string, ReadonlyArray<string>>>;
  /** Times with a meeting they are not known to have accepted. */
  readonly maybe: Readonly<Record<string, ReadonlyArray<string>>>;
  /** What takes a day or longer, which can leave time in between. */
  readonly wholeDays: ReadonlyArray<{
    readonly title: string;
    readonly start: string;
    readonly end: string;
    readonly lastDay: string;
    readonly myResponse?: string | undefined;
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
      const day = formatLocalIso(fromMs).slice(0, 10);
      const isSameDay = formatLocalIso(toMs).startsWith(day);
      return { day, hours: `${writeHour(fromMs)}-${isSameDay ? writeHour(toMs) : "24:00"}` };
    });
  const byDay = Map.groupBy(written, ({ day }) => day);
  return Object.fromEntries(
    [...byDay].map(([day, entries]) => [day, entries.map(({ hours }) => hours)]),
  );
}

/** Whether they go to an event. Apple Calendar does not always pass on what they answered. */
function isCertain(row: CalendarRowSql): boolean {
  const own = listAsked(row).find(({ role }) => role === "You");
  return row.rsvp_status === "accepted" && (own?.responseStatus ?? "accepted") === "accepted";
}

/** An answer that was given in another app can still be missing. */
const describeAnswer = ({ rsvp_status: answer }: CalendarRowSql) =>
  answer === "accepted" ? "no answer known" : answer;

/** The same for the copies of a meeting, of which one can be accepted and another still waiting. */
const toCopyKey = (row: CalendarRowSql) =>
  [toComparedTitle(row.title), row.start_at, row.end_at, row.is_all_day].join("\n");

const isLong = (row: CalendarRowSql) => row.is_all_day === 1 || row.end_at - row.start_at >= DAY_MS;

/**
 * Says when the owner is busy in a time range, in the allowed calendars, without what it is. Gives
 * nothing when there is no calendar to read.
 */
function listScopedBusyTimes(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  range: TimeRange,
): BusyDays | undefined {
  const going = readEvents(db, accountIds, range).filter(
    (row) => row.is_cancelled !== 1 && row.rsvp_status !== "declined",
  );
  if (going.length === 0 && !hasReadableCalendar(db, accountIds)) return undefined;
  const acceptedKeys = new Set(going.filter(isCertain).map(toCopyKey));
  const isAccepted = (row: CalendarRowSql) => acceptedKeys.has(toCopyKey(row));
  const rows = foldCalendars(going).map(({ row }) => row);
  const timed = rows.filter((row) => !isLong(row) && row.end_at > row.start_at);
  const toTime = (row: CalendarRowSql): TimeRange => ({
    fromMs: Math.max(row.start_at, range.fromMs),
    toMs: Math.min(row.end_at, range.toMs),
  });
  return {
    busy: writeByDay(timed.filter(isAccepted).map(toTime)),
    maybe: writeByDay(timed.filter((row) => !isAccepted(row)).map(toTime)),
    wholeDays: rows.filter(isLong).map((row) => ({
      title: row.title,
      ...describeTimes(row),
      lastDay: describeLastDay(row),
      myResponse: isAccepted(row) ? undefined : describeAnswer(row),
    })),
  };
}

/** The calendars a connection may read. */
export interface ScopedCalendar {
  listEvents(range: TimeRange, page: Page): ScopedEventList;
  listBusyTimes(range: TimeRange): BusyDays | undefined;
  /** Whether the person lets Airdust change calendars at all. */
  readonly canChange: boolean;
  /** Reads an event to change it, or says why that is not possible. */
  findChangeable(id: string): ChangeableEvent | UnchangeableReason;
  /** How people are invited to events of a calendar, or nothing when they cannot be. */
  findInviteKind(calendarId: string): InviteRoute["kind"] | undefined;
}

/** Opens the calendars of the allowed accounts. */
export function openScopedCalendar(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
): ScopedCalendar {
  const { db, safety } = store;
  return {
    listEvents: (range, page) => listScopedEvents(db, accountIds, { range, page }),
    listBusyTimes: (range) => listScopedBusyTimes(db, accountIds, range),
    canChange: safety.allowCalendarChanges,
    findChangeable: (id) =>
      findReadableEvent(db, accountIds, id) === undefined
        ? "notFound"
        : findChangeableEvent(db, accountIds, id),
    findInviteKind: (calendarId) =>
      accountIds.includes(calendarId) ? findKeptInviteRoute(db, calendarId)?.kind : undefined,
  };
}
