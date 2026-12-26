import { useMemo } from "react";

import { CHAT_TEXT_EDGE } from "../lib/chatColumn.ts";
import { chatDraftKey } from "../lib/chatDelivery.ts";
import type { ChatHeading } from "../lib/chatHeading.ts";
import type { DraftText } from "../lib/draftText.ts";
import { useOpenedConversation, useOpenedThread } from "../lib/useConversationReading.ts";
import type { OpenedMention } from "../lib/useOpenInboxThread.ts";
import type { ChatEntry, InboxItem } from "../lib/workspaceTypes.ts";
import { ChatHeaderBar } from "./ChatHeaderBar.tsx";
import { ChatMessageList } from "./ChatMessageList.tsx";
import { ChatScrollArea } from "./ChatScrollArea.tsx";
import { InboxTriageButtons } from "./InboxTriageButtons.tsx";
import { LockedComposerBar } from "./LockedComposerBar.tsx";

interface InboxChatPaneProps {
  readonly item: InboxItem;
  /** Absent when the conversation is not in the chat list. */
  readonly listedHeading: ChatHeading | undefined;
  readonly openedMention: OpenedMention;
  readonly onShowNewerMention: () => void;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly allowSend: boolean;
  readonly revision: number;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onEnableSend: () => void;
  readonly onOpenChannelStream: (channelId: string, threadParentId?: string) => void;
  readonly onToggleReaction: (messageId: string, emoji: string) => void;
  readonly onSendMessage: (text: DraftText, sendId: string | undefined) => Promise<boolean>;
}

/** For a conversation that is not in the chat list. Only the name of a channel starts with a `#`. */
function describeUnlistedChat(item: InboxItem): ChatHeading {
  const isChannel = item.title.startsWith("#");
  return {
    name: isChannel ? item.title.slice(1) : item.title,
    source: item.source === "slack" ? "slack" : "teams",
    workspaceName: item.account,
    face: isChannel
      ? undefined
      : {
          initials: item.initials ?? "",
          tint: item.tint ?? "a",
          avatarUrl: item.avatarUrl,
          presence: "unknown",
        },
  };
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
    <div className={`py-[11px] text-[13px] text-ink-muted ${CHAT_TEXT_EDGE}`}>
      Earlier messages in this thread could not be loaded.
    </div>
  );
}

/** Inline chat preview pane inside Unified Inbox matching Doop `02` compact conversation rhythm. */
export function InboxChatPane({
  item,
  listedHeading,
  openedMention,
  onShowNewerMention,
  messages,
  allowSend,
  revision,
  onSettle,
  onRestoreToInbox,
  onOpenSnooze,
  onEnableSend,
  onOpenChannelStream,
  onToggleReaction,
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
  const heading = listedHeading ?? describeUnlistedChat(item);
  const place = isThread ? `Thread · ${heading.workspaceName}` : heading.workspaceName;
  const hasThreads = heading.source === "slack" || heading.face === undefined;
  return (
    <main className="airdust-sheet-canvas @container flex min-w-0 flex-col overflow-hidden">
      <ChatHeaderBar heading={{ ...heading, workspaceName: place }}>
        <InboxTriageButtons
          item={item}
          onSettle={onSettle}
          onRestoreToInbox={onRestoreToInbox}
          onOpenSnooze={onOpenSnooze}
        />
      </ChatHeaderBar>

      <ChatScrollArea
        key={chatDraftKey(channelId, threadParentId)}
        channelId={channelId}
        messages={messages}
        threadParentId={threadParentId}
        isOpened={!item.unread || openedMention.hasNewer}
        openedMessage={openedMessage}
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
            onToggleReaction,
            onOpenChannel: onOpenChannelStream,
          }}
        />
      </ChatScrollArea>

      {openedMention.isNewerElsewhere && (
        <button
          type="button"
          onClick={onShowNewerMention}
          className="airdust-press mx-auto mb-2 flex max-w-[668px] cursor-pointer gap-1.5 rounded-[8px] border border-hairline-strong px-3 py-1.5 text-[12.5px] text-ink"
        >
          <span className="shrink-0 font-medium">New from {item.sender}</span>
          <span className="truncate text-ink-secondary">{item.snippet}</span>
        </button>
      )}
      <LockedComposerBar
        key={item.id}
        isChat
        draftKey={chatDraftKey(channelId, threadParentId)}
        label={isThread ? "Reply in thread" : `Message ${item.title}`}
        allowSend={allowSend}
        onEnableSend={onEnableSend}
        onSend={(text, _recipients, _files, sendId) => onSendMessage(text, sendId)}
      />
    </main>
  );
}
