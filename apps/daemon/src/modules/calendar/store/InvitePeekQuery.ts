import type { DatabaseSync } from "node:sqlite";

import type { HoverPeekView, RsvpHorizonView } from "@airdust/contracts";
import { findOverlappingEvents, isSameOccurrence } from "@airdust/shared/calendar/calendarLayout";

import { startOfDay } from "./calendarDaySlices.ts";
import { queryRsvpHorizon } from "./CalendarHorizonQuery.ts";
import { queryCalendarEvent } from "./CalendarQueries.ts";
import { queryVisibleCalendarEvents } from "./CalendarViewQuery.ts";

type LaneBlock = RsvpHorizonView["laneBlocks"][number];

function toSpan(block: Pick<LaneBlock, "startHour" | "durationMinutes"> | undefined) {
  return block && { startHour: block.startHour, durationMinutes: block.durationMinutes };
}

function findClashBlock(
  clash: RsvpHorizonView["clash"],
  laneBlocks: RsvpHorizonView["laneBlocks"],
): LaneBlock | undefined {
  return laneBlocks.find(
    (block) =>
      !block.isTarget &&
      block.accountId === clash?.accountId &&
      block.title === clash.title &&
      block.startHour === clash.startHour,
  );
}

function findOvernightClash(
  db: DatabaseSync,
  horizon: RsvpHorizonView,
  clock: { readonly nowMs: number; readonly useUtc: boolean },
): RsvpHorizonView["clash"] {
  if (horizon.clash !== undefined) return horizon.clash;
  const nextMidnight = startOfDay(horizon.startAt, clock.useUtc, 1);
  if (horizon.endAt <= nextMidnight) return undefined;
  const target = queryCalendarEvent(db, {
    id: horizon.eventId,
    nowMs: clock.nowMs,
    useUtc: clock.useUtc,
  });
  if (target === undefined || target.isCancelled) return undefined;
  const spanning = queryVisibleCalendarEvents(db, {
    mode: clock.useUtc ? "local-fixtures" : "live",
    nowMs: clock.nowMs,
    rangeStartMs: target.startAt,
    rangeEndMs: target.endAt,
  }).filter((ev) => !isSameOccurrence(ev, target));
  const other = findOverlappingEvents(target, [...spanning, target])[0];
  if (other === undefined) return undefined;
  const sharedMs = Math.min(target.endAt, other.endAt) - Math.max(target.startAt, other.startAt);
  return {
    title: other.title,
    accountId: other.accountId,
    calendarId: other.calendarId,
    owningAccounts: other.owningAccounts,
    startHour: other.startHour,
    minutes: Math.round(sharedMs / 60_000),
  };
}

/** Describes an invite on the hover card of its inbox row. None when its event is gone. */
export function queryInvitePeek(
  db: DatabaseSync,
  inviteId: string,
  clock: { readonly nowMs: number; readonly useUtc: boolean },
): HoverPeekView | undefined {
  const horizon = queryRsvpHorizon(db, inviteId, clock.nowMs, clock.useUtc);
  if (horizon === undefined) return undefined;
  const { title, timeRange, isAllDay } = horizon;
  const clash = findOvernightClash(db, horizon, clock);
  return {
    kind: "calendar",
    title,
    timeRange,
    isDeclined: horizon.rsvpStatus === "declined",
    span: isAllDay ? undefined : toSpan(horizon.laneBlocks.find((block) => block.isTarget)),
    clash,
    clashSpan: toSpan(findClashBlock(clash, horizon.laneBlocks)),
    freeSlot: toSpan(horizon.suggestedSlot),
  };
}
