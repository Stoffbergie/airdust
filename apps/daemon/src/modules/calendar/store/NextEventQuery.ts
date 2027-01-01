import type { WorkspaceSnapshot } from "@airdust/contracts";

import { nextMinuteMs } from "../../../store/queryRows.ts";
import type { SnapshotParts } from "../../../store/SnapshotParts.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { queryOwnMailAddresses } from "../../mail/store/ownMail.ts";
import { findNextEvent } from "./calendarDaySlices.ts";
import { readCalendarOfNow } from "./calendarOfNow.ts";
import type { CalendarViewContext } from "./CalendarViewQuery.ts";
import { describeMeetingCalls, listMeetingsNow } from "./meetingCalls.ts";

/** Reads the next event, and the meetings that are on or about to start. */
export function readEventsOfNow(
  store: StoreDb,
  options: CalendarViewContext & {
    readonly parts: SnapshotParts;
    /** What tells one day from another. */
    readonly day: string;
  },
): Pick<WorkspaceSnapshot, "meetingsNow" | "nextUpcomingEvent"> {
  const { mode, nowMs, parts, day } = options;
  const { events, version } = readCalendarOfNow(store, options);
  const calendar = String(version);
  return {
    meetingsNow: parts.read("meetingsNow", nowMs, {
      inputs: [calendar, describeMeetingCalls()],
      read: () => listMeetingsNow(events, nowMs),
      changesAtMs: () => nextMinuteMs(nowMs),
    }),
    nextUpcomingEvent: parts.read("nextUpcomingEvent", nowMs, {
      inputs: [calendar, day],
      read: () =>
        findNextEvent(events, nowMs, {
          useUtc: mode === "local-fixtures",
          ownAddresses: queryOwnMailAddresses(store.db),
        }),
      changesAtMs: (next) => {
        const marks = [nextMinuteMs(nowMs), next?.startAt, next?.endAt].filter(
          (ms): ms is number => ms !== undefined && ms > nowMs,
        );
        return Math.min(...marks);
      },
    }),
  };
}
