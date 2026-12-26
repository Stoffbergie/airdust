import type { DatabaseSync } from "node:sqlite";

import type { HoverPeekView, RsvpHorizonView } from "@airdust/contracts";

import { queryRsvpHorizon } from "./CalendarHorizonQuery.ts";

type LaneBlock = RsvpHorizonView["laneBlocks"][number];

function toSpan(block: Pick<LaneBlock, "startHour" | "durationMinutes"> | undefined) {
  return block && { startHour: block.startHour, durationMinutes: block.durationMinutes };
}

function findClashBlock({ clash, laneBlocks }: RsvpHorizonView): LaneBlock | undefined {
  return laneBlocks.find(
    (block) =>
      !block.isTarget &&
      block.accountId === clash?.accountId &&
      block.title === clash.title &&
      block.startHour === clash.startHour,
  );
}

/** Describes an invite on the hover card of its inbox row. None when its event is gone. */
export function queryInvitePeek(
  db: DatabaseSync,
  inviteId: string,
  clock: { readonly nowMs: number; readonly useUtc: boolean },
): HoverPeekView | undefined {
  const horizon = queryRsvpHorizon(db, inviteId, clock.nowMs, clock.useUtc);
  if (horizon === undefined) return undefined;
  const { title, timeRange, isAllDay, clash } = horizon;
  return {
    kind: "calendar",
    title,
    timeRange,
    isDeclined: horizon.rsvpStatus === "declined",
    span: isAllDay ? undefined : toSpan(horizon.laneBlocks.find((block) => block.isTarget)),
    clash,
    clashSpan: toSpan(findClashBlock(horizon)),
    freeSlot: toSpan(horizon.suggestedSlot),
  };
}
