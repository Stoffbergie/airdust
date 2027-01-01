import { HoverCardTrigger } from "@ui-sdk/react/hover-card";
import { ListboxItem } from "@ui-sdk/react/listbox";
import { memo } from "react";

import { useAgentCopyNote } from "../lib/agentCopy.ts";
import { isFolderRow } from "../lib/inboxItems.ts";
import { useMarkedItem } from "../lib/inboxMarks.ts";
import {
  type InboxRowProps,
  isSameRow,
  resolveRowActionSpace,
  resolveRowCue,
  resolveRowName,
  resolveRowSubtitle,
  ROW_TIME_CLASS,
} from "../lib/inboxRowText.ts";
import { useReachedRow } from "../lib/useReachedRow.ts";
import { FoundText } from "./FoundText.tsx";
import { InboxRowActions } from "./InboxRowActions.tsx";
import { InboxRowPicture } from "./InboxRowPicture.tsx";
import { InboxRowTime } from "./InboxRowTime.tsx";
import { OverlapCue } from "./ui/overlap-cue.tsx";

/** Something in the inbox, on two lines. */
export const InboxFeedRow = memo(function InboxFeedRow({
  item: loadedItem,
  index,
  rsvp,
  hoverController,
  isPointed,
}: InboxRowProps) {
  const item = useMarkedItem(loadedItem);
  const subtitle = resolveRowSubtitle(item, rsvp);
  const cue = resolveRowCue(item, rsvp);
  const hasActions = !isFolderRow(item);
  const reached = useReachedRow();
  const hasCopyNote = useAgentCopyNote(item.id) !== undefined;

  return (
    <HoverCardTrigger
      controller={hoverController}
      payload={loadedItem}
      render={
        <div
          data-row={item.id}
          onPointerEnter={reached.onReach}
          onFocus={reached.onReach}
          className={`relative w-full ${hasActions ? "airdust-line group" : ""}`}
        />
      }
    >
      <ListboxItem
        value={item.id}
        index={index}
        label={resolveRowName(item)}
        data-inbox-id={item.id}
        data-pointed={isPointed === true ? "" : undefined}
        className={`airdust-row flex h-[52px] w-full cursor-pointer scroll-mt-8 scroll-mb-2 items-center gap-2.5 rounded-[8px] px-2.5 text-left outline-none select-none focus-visible:outline-none data-[selected]:bg-surface-selected ${resolveRowActionSpace(item)}`}
      >
        <InboxRowPicture item={item} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`truncate text-[13.5px] leading-[18px] ${
                item.unread ? "font-semibold text-ink" : "font-normal text-ink-secondary"
              }`}
            >
              <FoundText text={resolveRowName(item)} />
            </span>
            <span className={`inline-flex shrink-0 ${hasCopyNote ? "" : ROW_TIME_CLASS}`}>
              <InboxRowTime item={item} />
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            <span
              className={`truncate text-[12.5px] leading-[17px] ${
                item.unread ? "text-ink-secondary" : "text-ink-muted"
              }`}
            >
              {subtitle}
            </span>
            {cue !== undefined && <OverlapCue label={cue} compact />}
          </div>
        </div>
      </ListboxItem>
      {hasActions && reached.isReached && <InboxRowActions item={item} />}
    </HoverCardTrigger>
  );
}, isSameRow);
