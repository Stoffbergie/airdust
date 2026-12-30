import type { HoverCardController } from "@ui-sdk/react/hover-card";

import { isSameItem } from "./inboxItems.ts";
import type { InboxItem, RsvpStatus } from "./workspaceTypes.ts";

/** What a row says after the name: the subject, the last message, or how an invite was answered. */
export function resolveRowSubtitle(item: InboxItem, rsvp: RsvpStatus | undefined): string {
  if (item.kind === "calendar" && rsvp === "proposed") return `Proposed new time · ${item.title}`;
  if (item.kind === "calendar" && rsvp === "declined") return `Declined · ${item.title}`;
  if (item.draftText !== undefined) return `Draft: ${item.draftText}`;
  if (item.kind === "channel") {
    return item.title === item.sender ? item.snippet : `${item.title} · ${item.snippet}`;
  }
  return item.title;
}

/** A warning beside a row, such as that a meeting overlaps with another. */
export function resolveRowCue(item: InboxItem, rsvp: RsvpStatus | undefined): string | undefined {
  if (item.kind === "calendar" && (rsvp === "proposed" || rsvp === "declined")) return undefined;
  return item.cue;
}

/** What a row of the inbox is made from, on one line or on two. */
export interface InboxRowProps {
  readonly item: InboxItem;
  readonly index: number;
  readonly rsvp: RsvpStatus | undefined;
  readonly hoverController: HoverCardController<InboxItem>;
}

/** Whether a row can stay as it is rendered. */
export function isSameRow(prev: InboxRowProps, next: InboxRowProps): boolean {
  return (
    prev.index === next.index &&
    prev.rsvp === next.rsvp &&
    prev.hoverController === next.hoverController &&
    isSameItem(prev.item, next.item)
  );
}
