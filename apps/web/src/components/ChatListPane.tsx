import { Listbox } from "@ui-sdk/react/listbox";
import { type KeyboardEvent, type MouseEvent, useMemo } from "react";

import { listChatRows } from "../lib/chatRows.ts";
import { noteTyping, useSingleKeyShortcuts } from "../lib/useSingleKeyShortcuts.ts";
import { useSteadyChats } from "../lib/useSteadyChats.ts";
import type { AccountSummary, ChatChannel, DirectMessageThread } from "../lib/workspaceTypes.ts";
import { ChatListRow } from "./ChatListRow.tsx";
import { ListHeaderBar } from "./ListHeaderBar.tsx";

interface ChatListPaneProps {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly activeChatId: string;
  readonly shortcutsDisabled: boolean;
  readonly onSelectChat: (id: string) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

function ChatListEmpty(props: {
  readonly hasChannels: boolean;
  readonly onOpenPicker: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col items-start gap-2 px-[18px] py-4 text-[12.5px] leading-[1.5] text-ink-muted">
      <span>Direct messages and channels that mention you show up here.</span>
      {props.hasChannels && (
        <button
          type="button"
          onClick={props.onOpenPicker}
          className="cursor-pointer font-semibold text-ink hover:underline"
        >
          Find a channel
        </button>
      )}
    </div>
  );
}

function noteTypedName(event: KeyboardEvent) {
  const isTyping = event.key.length === 1 && event.key !== " ";
  if (isTyping && !event.metaKey && !event.ctrlKey) noteTyping(event);
}

/** Direct messages, group chats and channels that mentioned the user in one list, newest first. */
export function ChatListPane(props: ChatListPaneProps) {
  const { channels, directMessages, accounts, activeChatId } = props;
  const rows = useMemo(
    () => listChatRows(channels, directMessages, accounts),
    [channels, directMessages, accounts],
  );
  const { chats, listProps } = useSteadyChats(rows, activeChatId);
  const activeIndex = chats.findIndex(({ row }) => row.id === activeChatId);
  const next = chats[activeIndex + 1];
  const previous = chats[activeIndex - 1];
  const openNext = () => {
    if (next !== undefined) props.onSelectChat(next.row.id);
  };
  const openPrevious = () => {
    if (previous !== undefined) props.onSelectChat(previous.row.id);
  };
  const returnToOpenChat = (event: MouseEvent) => {
    const row = (event.target as Element).closest<HTMLElement>("[data-chat-id]");
    if (row?.dataset["chatId"] === activeChatId) props.onSelectChat(activeChatId);
  };
  useSingleKeyShortcuts(!props.shortcutsDisabled, {
    j: openNext,
    k: openPrevious,
    arrowdown: next === undefined ? undefined : openNext,
    arrowup: previous === undefined ? undefined : openPrevious,
  });

  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
      <ListHeaderBar
        title="Chats"
        onOpenSearch={props.onOpenSearch}
        onOpenCompose={props.onOpenCompose}
      />
      {rows.length === 0 ? (
        <ChatListEmpty hasChannels={channels.length > 0} onOpenPicker={props.onOpenCompose} />
      ) : (
        <Listbox
          {...listProps}
          aria-label="Chats"
          activation="automatic"
          value={activeIndex >= 0 ? activeChatId : null}
          onValueChange={(id) => {
            if (id !== null) props.onSelectChat(id);
          }}
          onClick={returnToOpenChat}
          onKeyDownCapture={noteTypedName}
          className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-2 outline-none select-none [overflow-anchor:none]"
        >
          {chats.map(({ row }) => (
            <ChatListRow key={row.id} row={row} />
          ))}
        </Listbox>
      )}
    </section>
  );
}
