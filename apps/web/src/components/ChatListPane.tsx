import { Listbox } from "@ui-sdk/react/listbox";
import { type KeyboardEvent, type SyntheticEvent, useMemo, useState } from "react";

import { chatRowLabel, type ChatRow, listChatRows } from "../lib/chatRows.ts";
import { useRowsInView } from "../lib/useRowsInView.ts";
import { noteTyping, useSingleKeyShortcuts } from "../lib/useSingleKeyShortcuts.ts";
import { LIST_PADDING, useSteadyChats } from "../lib/useSteadyChats.ts";
import type { AccountSummary, ChatChannel, DirectMessageThread } from "../lib/workspaceTypes.ts";
import { ChatListRow } from "./ChatListRow.tsx";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";
import { WindowedRows } from "./ui/windowed-rows.tsx";

interface ChatListPaneProps {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly activeChatId: string;
  readonly openCount: number;
  readonly shortcutsDisabled: boolean;
  /** A click is on the row itself, or Enter there. Going through the list with the keys is not. */
  readonly onSelectChat: (id: string, how: { readonly isClick: boolean }) => void;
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

function chatIdAt(event: SyntheticEvent): string | null {
  const row = (event.target as Element).closest<HTMLElement>("[data-chat-id]");
  return row?.dataset["chatId"] ?? null;
}

function noteTypedName(event: KeyboardEvent) {
  const isTyping = event.key.length === 1 && event.key !== " ";
  if (isTyping && !event.metaKey && !event.ctrlKey) noteTyping(event);
}

function ChatList(props: {
  readonly rows: ReadonlyArray<ChatRow>;
  readonly activeChatId: string;
  readonly openCount: number;
  readonly shortcutsDisabled: boolean;
  readonly onSelectChat: ChatListPaneProps["onSelectChat"];
}) {
  const { activeChatId } = props;
  const { chats, listRef, startsAt, isPlaceKept, listProps } = useSteadyChats(
    props.rows,
    activeChatId,
    props.openCount,
  );
  const inView = useRowsInView(listRef, startsAt);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const items = useMemo(
    () => chats.map(({ row }) => ({ value: row.id, label: chatRowLabel(row) })),
    [chats],
  );
  const activeIndex = chats.findIndex(({ row }) => row.id === activeChatId);
  const focusedIndex = chats.findIndex(({ row }) => row.id === focusedId);
  const next = chats[activeIndex + 1];
  const previous = chats[activeIndex - 1];
  const openNext = () => {
    if (next !== undefined) props.onSelectChat(next.row.id, { isClick: false });
  };
  const openPrevious = () => {
    if (previous !== undefined) props.onSelectChat(previous.row.id, { isClick: false });
  };
  const returnToOpenChat = (event: SyntheticEvent) => {
    if (chatIdAt(event) === activeChatId) props.onSelectChat(activeChatId, { isClick: true });
  };
  useSingleKeyShortcuts(!props.shortcutsDisabled, {
    j: openNext,
    k: openPrevious,
    arrowdown: next === undefined ? undefined : openNext,
    arrowup: previous === undefined ? undefined : openPrevious,
  });

  return (
    <Listbox
      {...listProps}
      aria-label="Chats"
      activation="automatic"
      keepInView={!isPlaceKept || focusedId !== null}
      items={items}
      value={activeIndex >= 0 ? activeChatId : null}
      onValueChange={(id, { reason }) => {
        if (id !== null) props.onSelectChat(id, { isClick: reason === "item-press" });
      }}
      onHighlight={setFocusedId}
      onFocus={(event) => setFocusedId(chatIdAt(event))}
      onClick={returnToOpenChat}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.repeat) returnToOpenChat(event);
      }}
      onKeyDownCapture={noteTypedName}
      className="relative isolate flex-1 overflow-y-auto px-2 py-[8px] outline-none select-none [overflow-anchor:none]"
    >
      <HoverGlide rows=".airdust-row" className="rounded-[8px] bg-surface-hover" />
      <WindowedRows
        count={chats.length}
        top={LIST_PADDING}
        inView={inView}
        kept={[Math.max(activeIndex, 0), focusedIndex]}
      >
        {(index) => {
          const { row } = chats[index]!;
          return <ChatListRow key={row.id} row={row} index={index} />;
        }}
      </WindowedRows>
    </Listbox>
  );
}

/** Direct messages, group chats and channels that mentioned the user in one list, newest first. */
export function ChatListPane(props: ChatListPaneProps) {
  const { channels, directMessages, accounts } = props;
  const rows = useMemo(
    () => listChatRows(channels, directMessages, accounts),
    [channels, directMessages, accounts],
  );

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
        <ChatList
          rows={rows}
          activeChatId={props.activeChatId}
          openCount={props.openCount}
          shortcutsDisabled={props.shortcutsDisabled}
          onSelectChat={props.onSelectChat}
        />
      )}
    </section>
  );
}
