import { HoverCardTrigger } from "@ui-sdk/react/hover-card";
import { ListboxItem } from "@ui-sdk/react/listbox";
import { memo } from "react";

import { useMarkedItem } from "../lib/inboxMarks.ts";
import {
  type InboxRowProps,
  isSameRow,
  resolveRowCue,
  resolveRowSubtitle,
} from "../lib/inboxRowText.ts";
import { InboxRowPicture } from "./InboxRowPicture.tsx";
import { InboxRowTime } from "./InboxRowTime.tsx";
import { OverlapCue } from "./ui/overlap-cue.tsx";

/** Something in the inbox, on two lines. */
export const InboxFeedRow = memo(function InboxFeedRow({
  item: loadedItem,
  index,
  rsvp,
  hoverController,
}: InboxRowProps) {
  const item = useMarkedItem(loadedItem);
  const subtitle = resolveRowSubtitle(item, rsvp);
  const cue = resolveRowCue(item, rsvp);

  return (
    <HoverCardTrigger
      controller={hoverController}
      payload={loadedItem}
      render={<div className="w-full" />}
    >
      <ListboxItem
        value={item.id}
        index={index}
        label={item.sender}
        data-inbox-id={item.id}
        className="airdust-row flex h-[52px] w-full cursor-pointer scroll-my-2 items-center gap-2.5 rounded-[8px] px-2.5 text-left outline-none select-none focus-visible:outline-none data-[selected]:bg-surface-selected"
      >
        <InboxRowPicture item={item} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`truncate text-[13.5px] leading-[18px] ${
                item.unread ? "font-semibold text-ink" : "font-normal text-ink-secondary"
              }`}
            >
              {item.sender}
            </span>
            <InboxRowTime item={item} />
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
    </HoverCardTrigger>
  );
}, isSameRow);
