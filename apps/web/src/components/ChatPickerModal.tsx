import { type KeyboardEvent, useId, useRef, useState } from "react";

import { findChats } from "../lib/chatSearch.ts";
import type { ChatChannel, DirectMessageThread } from "../lib/workspaceTypes.ts";
import { ChatAvatar } from "./ui/chat-avatar.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";

function kindOf(chat: ChatChannel | DirectMessageThread): string {
  if (!("isGroup" in chat)) return "channel";
  return chat.isGroup ? "group chat" : "direct message";
}

function scrollIntoView(row: HTMLElement | null): void {
  row?.scrollIntoView({ block: "nearest" });
}

/** Quick picker modal opened from Chats "New message" to jump into a DM or channel composer. */
export function ChatPickerModal(props: {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly onPick: (id: string) => void;
  readonly onClose: () => void;
}) {
  const find = (query: string) => [
    ...findChats(props.directMessages, query),
    ...findChats(props.channels, query),
  ];
  const [filter, setFilter] = useState("");
  const [activeId, setActiveId] = useState(() => find("")[0]?.id);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const found = find(filter);
  const activeIndex = found.findIndex((chat) => chat.id === activeId);
  const handleFilterChange = (query: string) => {
    setFilter(query);
    setActiveId(find(query)[0]?.id);
    listRef.current?.scrollTo({ top: 0 });
  };
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      setActiveId(found[Math.min(activeIndex + 1, found.length - 1)]?.id);
    } else if (event.key === "ArrowUp") setActiveId(found[Math.max(activeIndex - 1, 0)]?.id);
    else if (event.key === "Enter" && found[activeIndex] !== undefined) {
      props.onPick(found[activeIndex].id);
    } else return;
    event.preventDefault();
  };

  return (
    <OverlayShell
      onClose={props.onClose}
      title="New chat message"
      align="top"
      widthClass="w-[460px]"
    >
      <div className="border-b border-hairline px-4 py-3">
        <div className="text-[13.5px] font-semibold text-ink">New chat message</div>
        <input
          type="text"
          aria-label="Filter chat channels and direct messages"
          value={filter}
          role="combobox"
          aria-expanded={found.length > 0}
          aria-controls={listId}
          aria-activedescendant={activeIndex < 0 ? undefined : `${listId}-${String(activeIndex)}`}
          onChange={(e) => handleFilterChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Name of a person, channel or team"
          className="mt-2 w-full rounded-[8px] border border-hairline bg-surface-subtle px-3 py-1.5 text-[13px] text-ink outline-none placeholder:text-ink-muted focus:border-hairline-strong"
        />
      </div>
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label="Chats"
        className="relative max-h-[300px] space-y-0.5 overflow-y-auto p-2"
      >
        {found.map((chat, index) => (
          <button
            key={chat.id}
            ref={index === activeIndex ? scrollIntoView : undefined}
            id={`${listId}-${String(index)}`}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={index === activeIndex}
            onMouseMove={() => setActiveId(chat.id)}
            onClick={() => props.onPick(chat.id)}
            className={`flex w-full cursor-pointer items-center gap-3 rounded-[8px] px-2.5 py-2 text-left text-[13px] ${
              index === activeIndex
                ? "bg-surface-selected [--avatar-ground:var(--surface-selected)]"
                : ""
            }`}
          >
            <ChatAvatar chat={chat} size="sm" />
            <span className="max-w-[60%] shrink-0 truncate font-medium text-ink">{chat.name}</span>
            <span className="sr-only">{kindOf(chat)}</span>
            <span className="ml-auto truncate text-[11.5px] text-ink-muted">
              {chat.workspaceName}
            </span>
          </button>
        ))}
        {found.length === 0 && (
          <div className="px-3 py-6 text-center text-[12.5px] text-ink-muted">
            No matching chat conversations.
          </div>
        )}
      </div>
    </OverlayShell>
  );
}
