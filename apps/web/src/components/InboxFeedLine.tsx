import { HoverCardTrigger } from "@ui-sdk/react/hover-card";
import { ListboxItem } from "@ui-sdk/react/listbox";
import { Check, Clock, Inbox } from "lucide-react";
import { memo } from "react";

import { useAgentCopyNote } from "../lib/agentCopy.ts";
import { isFolderRow, isPutAway } from "../lib/inboxItems.ts";
import { useMarkedItem } from "../lib/inboxMarks.ts";
import {
  type InboxRowProps,
  isSameRow,
  resolveRowCue,
  resolveRowSubtitle,
} from "../lib/inboxRowText.ts";
import type { InboxItem } from "../lib/workspaceTypes.ts";
import { InboxRowPicture } from "./InboxRowPicture.tsx";
import { InboxRowTime } from "./InboxRowTime.tsx";
import { OverlapCue } from "./ui/overlap-cue.tsx";

const ACTION_CLASS =
  "pointer-events-auto inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-[color-mix(in_oklab,var(--ink)_8%,transparent)] hover:text-ink";

/**
 * Buttons over the end of a line while the pointer is on it. The list handles their presses, and
 * the keyboard has the shortcuts and the menu of the row for the same.
 */
function LineActions({ item }: { readonly item: InboxItem }) {
  const isAway = isPutAway(item);
  const settleLabel = isAway ? "Move to Inbox" : "Settle";
  return (
    <span
      data-inbox-id={item.id}
      className="airdust-line-actions pointer-events-none absolute inset-y-0 right-0.5 flex items-center rounded-r-[7px] pl-1.5"
    >
      <button
        type="button"
        tabIndex={-1}
        data-line-action={isAway ? "restore" : "settle"}
        aria-label={settleLabel}
        title={settleLabel}
        className={ACTION_CLASS}
      >
        {isAway ? <Inbox size={15} strokeWidth={1.9} /> : <Check size={15} strokeWidth={2} />}
      </button>
      <button
        type="button"
        tabIndex={-1}
        data-line-action="snooze"
        aria-label="Snooze"
        title="Snooze"
        className={ACTION_CLASS}
      >
        <Clock size={15} strokeWidth={1.9} />
      </button>
    </span>
  );
}

/** Something in the inbox, on one line. */
export const InboxFeedLine = memo(function InboxFeedLine({
  item: loadedItem,
  index,
  rsvp,
  hoverController,
}: InboxRowProps) {
  const item = useMarkedItem(loadedItem);
  const cue = resolveRowCue(item, rsvp);
  const hasActions = !isFolderRow(item);
  const hasCopyNote = useAgentCopyNote(item.id) !== undefined;
  return (
    <HoverCardTrigger
      controller={hoverController}
      payload={loadedItem}
      render={<div className={`relative w-full ${hasActions ? "airdust-line group" : ""}`} />}
    >
      <ListboxItem
        value={item.id}
        index={index}
        label={item.sender}
        data-inbox-id={item.id}
        className="airdust-row flex h-[30px] w-full cursor-pointer scroll-my-2 items-center gap-2 rounded-[7px] px-2 text-left text-[13px] leading-[18px] outline-none select-none group-hover:pr-[58px] focus-visible:outline-none data-[selected]:bg-surface-selected"
      >
        <span className="flex w-7 shrink-0 [zoom:0.72] justify-center">
          <InboxRowPicture item={item} />
        </span>
        <span
          className={`max-w-[136px] shrink-0 truncate ${
            item.unread ? "font-bold text-ink" : "font-normal text-ink-secondary"
          }`}
        >
          {item.sender}
        </span>
        <span
          className={`min-w-0 flex-1 truncate ${
            item.unread ? "text-ink-secondary" : "text-ink-muted"
          }`}
        >
          {resolveRowSubtitle(item, rsvp)}
        </span>
        {cue !== undefined && <OverlapCue label={cue} compact />}
        <span
          className={`inline-flex shrink-0 ${hasCopyNote ? "" : "airdust-line-time group-hover:hidden"}`}
        >
          <InboxRowTime item={item} />
        </span>
      </ListboxItem>
      {hasActions && <LineActions item={item} />}
    </HoverCardTrigger>
  );
}, isSameRow);
