import type { MeetingNowView } from "@airdust/contracts";
import { findCallApp } from "@airdust/shared/calendarLinks";
import { formatClock } from "@airdust/shared/inboxTime";

import type { Clock } from "./useClock.ts";

const MINUTE_MS = 60_000;

/** What the row of a meeting says about it. */
interface MeetingNowWords {
  readonly when: string;
  readonly state: string;
  /** Whether it is worth going in: it is on, about to start, or nobody can tell. */
  readonly isDue: boolean;
}

/** Counts minutes the way a clock does, as the time now is also a whole minute. */
function minutesSince(fromMs: number, nowMs: number): number {
  return Math.max(0, Math.floor(nowMs / MINUTE_MS) - Math.floor(fromMs / MINUTE_MS));
}

function describeStarted(
  endAt: number,
  startedAt: number,
  { nowMs, useUtc }: Clock,
): MeetingNowWords {
  const minutesOver = minutesSince(endAt, nowMs);
  if (minutesOver > 0) {
    return { when: `${String(minutesOver)} min over`, state: "Still going", isDue: true };
  }
  const minutes = minutesSince(startedAt, nowMs);
  return {
    when: minutes === 0 ? "now" : `${String(minutes)} min`,
    state: `Started ${formatClock(startedAt, useUtc)}`,
    isDue: true,
  };
}

/** Says when a meeting is or was planned, and whether it really started. */
export function describeMeetingNow(meeting: MeetingNowView, clock: Clock): MeetingNowWords {
  const { startAt, endAt, call, joinUrl } = meeting;
  if (call?.startedAt !== undefined) return describeStarted(endAt, call.startedAt, clock);
  const minutesLeft = minutesSince(clock.nowMs, startAt);
  const isAhead = minutesLeft > 0;
  const isKnown = call !== undefined;
  const unknown =
    findCallApp(joinUrl) === "teams" ? "Can't see if it started" : "Can't see who is in";
  return {
    when: isAhead
      ? `in ${String(minutesLeft)} min`
      : `planned ${formatClock(startAt, clock.useUtc)}`,
    state: isKnown ? "Not started yet" : unknown,
    isDue: isAhead || !isKnown,
  };
}
