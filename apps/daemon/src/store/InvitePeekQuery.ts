import type { DatabaseSync } from "node:sqlite";

import type { HoverPeekView } from "@airdust/contracts";

import { queryRsvpHorizon } from "./CalendarHorizonQuery.ts";

interface InviteInboxRow {
  readonly id: string;
  readonly sender: string;
  readonly title: string;
  readonly time_label: string;
  readonly rev: number;
}

/** Describes an invite on the hover card of its inbox row. */
export function queryInvitePeek(
  db: DatabaseSync,
  row: InviteInboxRow,
  clock: { readonly nowMs: number; readonly useUtc: boolean },
): HoverPeekView {
  const horizon = queryRsvpHorizon(db, row.id, clock.nowMs, clock.useUtc);
  const clash = horizon?.clash;
  return {
    inboxId: row.id,
    kind: "calendar",
    rev: row.rev,
    headerLabel: "Calendar invite",
    timeLabel: row.time_label,
    title: row.sender,
    subtitle: horizon?.subtitle ?? row.title,
    overlapLabel: clash && `Overlaps ${clash.title} by ${String(clash.minutes)} min`,
    openSlotLabel: horizon?.suggestedSlot?.label,
    horizonBlocks: horizon?.laneBlocks.map((b) => ({
      title: b.title,
      startHour: b.startHour,
      durationMinutes: b.durationMinutes,
      lane: b.isTarget ? "primary" : "conflict",
      calendarTone: b.calendarTone,
    })),
  };
}
