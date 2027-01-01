import { HoverCardTrigger } from "@ui-sdk/react/hover-card";
import { ListboxItem } from "@ui-sdk/react/listbox";
import { memo } from "react";

import { useAgentCopyNote } from "../lib/agentCopy.ts";
import { FOUND_BY_PERSON } from "../lib/findChats.ts";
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

/** Something in the inbox, on one line. */
export const InboxFeedLine = memo(function InboxFeedLine({
  item: loadedItem,
  index,
  rsvp,
  hoverController,
  isPointed,
}: InboxRowProps) {
  const item = useMarkedItem(loadedItem);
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
        className={`airdust-row flex h-[30px] w-full cursor-pointer scroll-mt-9 scroll-mb-2 items-center gap-2 rounded-[7px] px-2 text-left text-[13px] leading-[18px] outline-none select-none focus-visible:outline-none data-[selected]:bg-surface-selected ${resolveRowActionSpace(item)}`}
      >
        <span className="flex w-7 shrink-0 [zoom:0.72] justify-center">
          <InboxRowPicture item={item} />
        </span>
        <span
          className={`max-w-[136px] shrink-0 truncate ${
            item.unread ? "font-bold text-ink" : "font-normal text-ink-secondary"
          }`}
        >
          <FoundText text={resolveRowName(item)} />
        </span>
        <span
          className={`min-w-0 flex-1 truncate ${
            item.unread ? "text-ink-secondary" : "text-ink-muted"
          }`}
        >
          {item.group === FOUND_BY_PERSON ? (
            <FoundText text={item.snippet} />
          ) : (
            resolveRowSubtitle(item, rsvp)
          )}
        </span>
        {cue !== undefined && <OverlapCue label={cue} compact />}
        <span className={`inline-flex shrink-0 ${hasCopyNote ? "" : ROW_TIME_CLASS}`}>
          <InboxRowTime item={item} />
        </span>
      </ListboxItem>
      {hasActions && reached.isReached && <InboxRowActions item={item} />}
    </HoverCardTrigger>
  );
}, isSameRow);
