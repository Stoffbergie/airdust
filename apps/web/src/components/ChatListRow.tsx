import { ListboxItem } from "@ui-sdk/react/listbox";
import { memo } from "react";

import { chatRowLabel, type ChatRow } from "../lib/chatRows.ts";
import { ChatAvatar } from "./ui/chat-avatar.tsx";

/** One conversation in the chat list: who or where, the last message, and what is unread. */
export const ChatListRow = memo(function ChatListRow({
  row,
  index,
}: {
  readonly row: ChatRow;
  readonly index: number;
}) {
  const isUnread = row.unread > 0;
  return (
    <ListboxItem
      value={row.id}
      index={index}
      label={chatRowLabel(row)}
      data-chat-id={row.id}
      className="airdust-row flex h-[52px] w-full shrink-0 cursor-pointer items-center gap-3 rounded-[8px] px-2.5 text-left -outline-offset-2 select-none data-[selected]:bg-surface-selected data-[selected]:outline-none"
    >
      <ChatAvatar chat={row.chat} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
            <span
              className={`truncate text-[13.5px] leading-[18px] ${
                isUnread ? "font-semibold text-ink" : "text-ink-secondary"
              }`}
            >
              {row.chat.name}
            </span>
            {row.place.length > 0 && (
              <span className="min-w-[56px] flex-1 shrink-[20] truncate text-[12px] text-ink-muted">
                {row.place}
              </span>
            )}
          </span>
          <span className="shrink-0 text-[11.5px] text-ink-muted tabular-nums">{row.time}</span>
        </div>
        <div className="mt-0.5 flex items-baseline gap-2 text-[12.5px] leading-[17px]">
          <span
            className={`min-w-0 flex-1 truncate ${isUnread ? "text-ink-secondary" : "text-ink-muted"}`}
          >
            {row.preview}
          </span>
          {row.chat.unsent === "not_sent" && (
            <span className="shrink-0 font-medium text-ink">Not sent</span>
          )}
          {row.chat.unsent === "waiting" && (
            <span className="shrink-0 text-ink-muted">Waiting to send</span>
          )}
          {isUnread && (
            <span className="shrink-0 text-[12px] font-semibold text-ink tabular-nums">
              {row.unread}
              <span className="sr-only"> unread</span>
            </span>
          )}
        </div>
      </div>
    </ListboxItem>
  );
});
