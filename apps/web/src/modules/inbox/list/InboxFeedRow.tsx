import { HoverCardTrigger } from "@ui-sdk/react/hover-card";
import { ListboxItem } from "@ui-sdk/react/listbox";
import { memo } from "react";

import { OverlapCue } from "../../../ui/overlap-cue.tsx";
import { useAgentCopyNote } from "../../agents/agentCopy.ts";
import { FoundText } from "../../search/FoundText.tsx";
import { isFolderRow } from "../inboxItems.ts";
import { useMarkedItem } from "../inboxMarks.ts";
import { InboxRowActions } from "./InboxRowActions.tsx";
import { InboxRowPicture } from "./InboxRowPicture.tsx";
import {
  type InboxRowProps,
  isSameRow,
  resolveRowActionSpace,
  resolveRowCue,
  resolveRowName,
  resolveRowSubtitle,
  ROW_TIME_CLASS,
} from "./inboxRowText.ts";
import { InboxRowTime } from "./InboxRowTime.tsx";
import { useReachedRow } from "./useReachedRow.ts";

/** Something in the inbox, on two lines. */
export const InboxFeedRow = memo(function InboxFeedRow({
  item: loadedItem,
  index,
  rsvp,
  hoverController,
  isPointed,
}: InboxRowProps) {
  const item = useMarkedItem(loadedItem);
  const isUnread = item.unread || item.hasUnreadInSettled === true;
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
        className={`airdust-row flex h-[52px] w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 text-left outline-none select-none focus-visible:outline-none data-[selected]:bg-surface-selected ${resolveRowActionSpace(item)}`}
      >
        <span data-part="picture" className="flex shrink-0">
          <InboxRowPicture item={item} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span
              data-part="name"
              className={`truncate text-[13.5px] leading-[18px] ${
                isUnread ? "font-semibold text-ink" : "font-normal text-ink-secondary"
              }`}
            >
              <FoundText text={resolveRowName(item)} />
            </span>
            <span
              data-part="time"
              className={`inline-flex shrink-0 ${hasCopyNote ? "" : ROW_TIME_CLASS}`}
            >
              <InboxRowTime item={item} />
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            <span
              data-part="text"
              className={`truncate text-[12.5px] leading-[17px] ${
                isUnread ? "text-ink-secondary" : "text-ink-muted"
              }`}
            >
              {subtitle}
            </span>
            {cue !== undefined && (
              <span data-part="cue" className="flex shrink-0">
                <OverlapCue label={cue} compact />
              </span>
            )}
          </div>
        </div>
      </ListboxItem>
      {hasActions && reached.isReached && <InboxRowActions item={item} />}
    </HoverCardTrigger>
  );
}, isSameRow);
