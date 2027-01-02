import type { HoverCardController } from "@ui-sdk/react/hover-card";

import type { InboxItem, RsvpStatus } from "../../../workspace/workspaceTypes.ts";
import { readFirstName } from "../../people/firstName.ts";
import { isFolderRow, isSameItem } from "../inboxItems.ts";
import { listPlaceActions } from "../placeActions.ts";

/** Who or what a row is from: a chat goes by its own name. */
export function resolveRowName(item: InboxItem): string {
  return item.kind === "channel" ? item.title : item.sender;
}

/** The last message of a chat, after who wrote it where that is not clear from its name. */
function describeLastMessage({ title, sender, snippet, answeredArrivedAt }: InboxItem): string {
  const isOwnOrDirect = answeredArrivedAt !== undefined || title === sender;
  return isOwnOrDirect ? snippet : `${readFirstName(sender)}: ${snippet}`;
}

/** What a row says after the name: the subject, the last message, or how an invite was answered. */
export function resolveRowSubtitle(item: InboxItem, rsvp: RsvpStatus | undefined): string {
  if (item.kind === "calendar" && rsvp === "proposed") return `Proposed new time · ${item.title}`;
  if (item.kind === "calendar" && rsvp === "declined") return `Declined · ${item.title}`;
  if (item.draftText !== undefined) return `Draft: ${item.draftText}`;
  if (item.kind === "channel") return describeLastMessage(item);
  return item.title;
}

/** A warning beside a row, such as that a meeting overlaps with another. */
export function resolveRowCue(item: InboxItem, rsvp: RsvpStatus | undefined): string | undefined {
  if (item.kind === "calendar" && (rsvp === "proposed" || rsvp === "declined")) return undefined;
  return item.cue;
}

/** Takes the time of a row away while its buttons show in that place. */
export const ROW_TIME_CLASS =
  "group-hover:hidden group-has-[[aria-selected=true]:focus-visible]:hidden";

const SPACE_BY_COUNT: Readonly<Record<number, string>> = {
  1: "group-hover:pr-[32px] aria-selected:focus-visible:pr-[32px]",
  2: "group-hover:pr-[58px] aria-selected:focus-visible:pr-[58px]",
  3: "group-hover:pr-[84px] aria-selected:focus-visible:pr-[84px]",
};

/** Whether a row has buttons. One without them keeps its time while the pointer is on it. */
export function hasRowActions(item: InboxItem): boolean {
  return !isFolderRow(item) && listPlaceActions(item).length > 0;
}

/** The room that a row leaves for its buttons while they show, so that nothing is under them. */
export function resolveRowActionSpace(item: InboxItem): string {
  if (!hasRowActions(item)) return "";
  return SPACE_BY_COUNT[listPlaceActions(item).length] ?? "";
}

/** What a row of the inbox is made from, on one line or on two. */
export interface InboxRowProps {
  readonly item: InboxItem;
  readonly index: number;
  readonly rsvp: RsvpStatus | undefined;
  readonly hoverController: HoverCardController<InboxItem>;
  /** Whether Enter opens it from the search box. */
  readonly isPointed?: boolean | undefined;
}

/** Whether a row can stay as it is rendered. */
export function isSameRow(prev: InboxRowProps, next: InboxRowProps): boolean {
  return (
    prev.index === next.index &&
    prev.rsvp === next.rsvp &&
    prev.isPointed === next.isPointed &&
    prev.hoverController === next.hoverController &&
    isSameItem(prev.item, next.item)
  );
}
