import { useMemo } from "react";

import { CHAT_TEXT_EDGE } from "../lib/chatColumn.ts";
import { chatDraftKey } from "../lib/chatDelivery.ts";
import { useOpenedConversation, useOpenedThread } from "../lib/useConversationReading.ts";
import type { OpenedMention } from "../lib/useOpenInboxThread.ts";
import type { ChatEntry, InboxItem } from "../lib/workspaceTypes.ts";
import { ChatMessageList } from "./ChatMessageList.tsx";
import { ChatScrollArea } from "./ChatScrollArea.tsx";
import { InboxTriageButtons } from "./InboxTriageButtons.tsx";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";

interface InboxChatPaneProps {
  readonly item: InboxItem;
  readonly openedMention: OpenedMention;
  readonly onShowNewerMention: () => void;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly allowSend: boolean;
  readonly revision: number;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onOpenChannelStream: (channelId: string, threadParentId?: string) => void;
  readonly onSendMessage: (body: string, sendId: string | undefined) => Promise<boolean>;
}

/** Loads the rest of the open thread, and says so when some of it is missing. */
function EarlierMessagesNote(props: {
  readonly channelId: string;
  readonly parentId: string;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly revision: number;
}) {
  const { channelId, parentId, messages, revision } = props;
  const loadStatus = useOpenedThread(channelId, parentId, revision);
  const parentMessage = messages.find((msg) => msg.id === parentId);
  const deliveredReplies = messages.filter(
    (msg) => msg.id !== parentId && msg.delivery === undefined,
  );
  const isMissingSome =
    parentMessage === undefined || deliveredReplies.length < parentMessage.replyCount;
  const isShown = loadStatus === "failed" || (loadStatus === "unreachable" && isMissingSome);
  if (!isShown) return null;
  return (
    <div className={`mt-6 text-[13px] text-ink-muted ${CHAT_TEXT_EDGE}`}>
      Earlier messages in this thread could not be loaded.
    </div>
  );
}

/** Inline chat preview pane inside Unified Inbox matching Doop `02` compact conversation rhythm. */
export function InboxChatPane({
  item,
  openedMention,
  onShowNewerMention,
  messages,
  allowSend,
  revision,
  onSettle,
  onRestoreToInbox,
  onOpenSnooze,
  onOpenChannelStream,
  onSendMessage,
}: InboxChatPaneProps) {
  const channelId = item.channelId ?? item.sender;
  const { threadParentId } = item;
  const isThread = threadParentId !== undefined;
  const openedId = messages.find((msg) => msg.createdAt === openedMention.at)?.id;
  const openedMessage = useMemo(
    () => (openedId === undefined ? null : { messageId: openedId, threadParentId: null }),
    [openedId],
  );
  useOpenedConversation(channelId);
  const hasThreads = item.source === "slack" || item.title.startsWith("#");
  return (
    <main className="airdust-sheet-canvas @container flex min-w-0 flex-col overflow-hidden">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-6">
        <div className="inline-flex min-w-0 items-center gap-2.5">
          <ChannelEmblem channelId={channelId} size="sm" />
          <span className="truncate text-[14px] font-semibold text-ink">{item.title}</span>
          <span className="truncate text-[12.5px] text-ink-muted">
            · {isThread ? `Thread · ${item.account}` : item.account}
          </span>
        </div>
        <InboxTriageButtons
          item={item}
          onSettle={onSettle}
          onRestoreToInbox={onRestoreToInbox}
          onOpenSnooze={onOpenSnooze}
        />
      </header>

      <ChatScrollArea
        key={chatDraftKey(channelId, threadParentId)}
        channelId={channelId}
        messages={messages}
        threadParentId={threadParentId}
        isOpened={!item.unread || openedMention.hasNewer}
        openedMessage={openedMessage}
        className="mx-auto w-full max-w-[740px] px-10 pb-4"
      >
        {isThread && (
          <EarlierMessagesNote
            channelId={channelId}
            parentId={threadParentId}
            messages={messages}
            revision={revision}
          />
        )}
        <ChatMessageList
          messages={messages}
          actions={{
            onOpenThread: hasThreads
              ? (parentId) => onOpenChannelStream(channelId, parentId)
              : undefined,
            onOpenChannel: onOpenChannelStream,
          }}
        />
      </ChatScrollArea>

      {openedMention.isNewerElsewhere && (
        <button
          type="button"
          onClick={onShowNewerMention}
          className="airdust-press mx-auto mb-2 flex max-w-[668px] cursor-pointer gap-1.5 rounded-full border border-hairline-strong px-3 py-1 text-[12px] text-ink"
        >
          <span className="shrink-0 font-medium">New from {item.sender}</span>
          <span className="truncate text-ink-secondary">{item.snippet}</span>
        </button>
      )}
      <LockedComposerBar
        key={item.id}
        isChat
        draftKey={chatDraftKey(channelId, threadParentId)}
        placeholder={isThread ? "Reply in thread..." : `Message ${item.title}...`}
        lockedAccount=""
        allowSend={allowSend}
        onSend={(body, _recipients, _files, sendId) => onSendMessage(body, sendId)}
      />
    </main>
  );
}
