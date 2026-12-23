import { Listbox } from "@ui-sdk/react/listbox";
import { useMemo } from "react";

import { listChatRows } from "../lib/chatRows.ts";
import { useSteadyChats } from "../lib/useSteadyChats.ts";
import type { ChatChannel, DirectMessageThread } from "../lib/workspaceTypes.ts";
import { ChatListRow } from "./ChatListRow.tsx";
import { ListHeaderBar } from "./ListHeaderBar.tsx";

interface ChatListPaneProps {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly activeChatId: string;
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

/** Direct messages, group chats and channels that mentioned the user in one list, newest first. */
export function ChatListPane(props: ChatListPaneProps) {
  const { channels, directMessages, activeChatId } = props;
  const rows = useMemo(() => listChatRows(channels, directMessages), [channels, directMessages]);
  const { chats, listProps } = useSteadyChats(rows, activeChatId);
  const isListed = rows.some((row) => row.id === activeChatId);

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
          value={isListed ? activeChatId : null}
          onValueChange={(id) => {
            if (id !== null) props.onSelectChat(id);
          }}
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
