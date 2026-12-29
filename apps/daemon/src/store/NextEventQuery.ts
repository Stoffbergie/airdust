// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { WorkspaceSnapshot } from "@airdust/contracts";

import { findNextEvent, toWallClock } from "./calendarDaySlices.ts";
import { queryVisibleCalendarEvents } from "./CalendarViewQuery.ts";
import { describeMeetingCalls, queryMeetingsNow } from "./meetingCalls.ts";
import { queryOwnMailAddresses } from "./ownMail.ts";
import { DAY_MS, nextMinuteMs } from "./queryRows.ts";
import type { SnapshotParts } from "./SnapshotParts.ts";

/** Reads from last month into the next, so that copies of a moved event are seen together. */
function queryNextEvent(
  db: DatabaseSync,
  { mode, nowMs }: { readonly mode: WorkspaceSnapshot["mode"]; readonly nowMs: number },
): WorkspaceSnapshot["nextUpcomingEvent"] {
  const useUtc = mode === "local-fixtures";
  const { year, monthIndex } = toWallClock(nowMs, useUtc);
  const startOfMonth = (month: number) =>
    useUtc ? Date.UTC(year, month, 1) : new Date(year, month, 1).getTime();
  const events = queryVisibleCalendarEvents(db, {
    rangeStartMs: startOfMonth(monthIndex) - 7 * DAY_MS,
    rangeEndMs: startOfMonth(monthIndex + 1) + 14 * DAY_MS,
    mode,
    nowMs,
  });
  return findNextEvent(events, nowMs, { useUtc, ownAddresses: queryOwnMailAddresses(db) });
}

/** Reads the next event, and the meetings that are on or about to start. */
export function readEventsOfNow(
  db: DatabaseSync,
  options: Parameters<typeof queryNextEvent>[1] & {
    readonly parts: SnapshotParts;
    /** What tells one day from another. */
    readonly day: string;
  },
): Pick<WorkspaceSnapshot, "meetingsNow" | "nextUpcomingEvent"> {
  const { nowMs, parts, day } = options;
  return {
    meetingsNow: parts.read("meetingsNow", nowMs, {
      inputs: [describeMeetingCalls()],
      read: () => queryMeetingsNow(db, options),
      changesAtMs: () => nextMinuteMs(nowMs),
    }),
    nextUpcomingEvent: parts.read("nextUpcomingEvent", nowMs, {
      inputs: [day],
      read: () => queryNextEvent(db, options),
      changesAtMs: (next) => {
        const marks = [nextMinuteMs(nowMs), next?.startAt, next?.endAt].filter(
          (ms): ms is number => ms !== undefined && ms > nowMs,
        );
        return Math.min(...marks);
      },
    }),
  };
}
