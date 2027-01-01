import type { MeetingNowView } from "@airdust/contracts";
import { findCallApp } from "@airdust/shared/calendar/calendarLinks";
import { formatClock } from "@airdust/shared/inbox/inboxTime";

import type { Clock } from "../../../ui/behaviour/useClock.ts";
import { countMinutes } from "./meetingTimes.ts";

/** What the row of a meeting says about it. */
interface MeetingNowWords {
  readonly when: string;
  readonly state: string;
  /** Whether it is worth going in: it is on, about to start, or nobody can tell. */
  readonly isDue: boolean;
}

function describeStarted(
  endAt: number,
  startedAt: number,
  { nowMs, useUtc }: Clock,
): MeetingNowWords {
  const minutesOver = countMinutes(endAt, nowMs);
  if (minutesOver > 0) {
    return { when: `${String(minutesOver)} min over`, state: "Still going", isDue: true };
  }
  const minutes = countMinutes(startedAt, nowMs);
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
  const minutesLeft = countMinutes(clock.nowMs, startAt);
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
