// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { WorkspaceSnapshot } from "@airdust/contracts";

import { findNextEvent, toWallClock } from "./calendarDaySlices.ts";
import { queryVisibleCalendarEvents } from "./CalendarViewQuery.ts";
import { queryOwnMailAddresses } from "./ownMail.ts";
import { DAY_MS } from "./queryRows.ts";

/** Reads from last month into the next, so that copies of a moved event are seen together. */
export function queryNextEvent(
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
