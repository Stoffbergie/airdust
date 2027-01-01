import { HoverCardTrigger } from "@ui-sdk/react/hover-card";
import { ListboxItem } from "@ui-sdk/react/listbox";
import { memo } from "react";

import { OverlapCue } from "../../../ui/overlap-cue.tsx";
import { useAgentCopyNote } from "../../agents/agentCopy.ts";
import { FOUND_BY_PERSON } from "../../chat/finder/findChats.ts";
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
  const isUnread = item.unread || item.unreadInSettled !== undefined;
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
        className={`airdust-row flex h-[30px] w-full cursor-pointer items-center gap-2 rounded-[7px] px-2 text-left text-[13px] leading-[18px] outline-none select-none focus-visible:outline-none data-[selected]:bg-surface-selected ${resolveRowActionSpace(item)}`}
      >
        <span className="flex w-7 shrink-0 [zoom:0.72] justify-center">
          <InboxRowPicture item={item} />
        </span>
        <span
          className={`max-w-[136px] shrink-0 truncate ${
            isUnread ? "font-bold text-ink" : "font-normal text-ink-secondary"
          }`}
        >
          <FoundText text={resolveRowName(item)} />
        </span>
        <span
          className={`min-w-0 flex-1 truncate ${
            isUnread ? "text-ink-secondary" : "text-ink-muted"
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
