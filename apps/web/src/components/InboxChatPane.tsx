import { useMemo } from "react";

import { chatDraftKey } from "../lib/chatDelivery.ts";
import { describeReplies } from "../lib/chatReplyLabel.ts";
import { formatReceivedDay } from "../lib/pastTime.ts";
import { useOpenedConversation, useOpenedThread } from "../lib/useConversationReading.ts";
import type { OpenedMention } from "../lib/useOpenInboxThread.ts";
import type { ChatEntry, InboxItem } from "../lib/workspaceTypes.ts";
import { ChatDeliveryNote } from "./ChatDeliveryNote.tsx";
import { ChatMessageContent } from "./ChatMessageContent.tsx";
import { ChatScrollArea } from "./ChatScrollArea.tsx";
import { InboxTriageButtons } from "./InboxTriageButtons.tsx";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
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

function InboxChatMessageRow(props: {
  readonly msg: ChatEntry;
  readonly onOpenThread: () => void;
}) {
  const { msg } = props;
  const repliesLabel = describeReplies(msg);
  return (
    <div
      data-chat-message={msg.id}
      className={`rounded-[8px] px-2.5 py-[7px] transition-colors ${
        msg.highlighted ? "bg-surface-hover" : ""
      }`}
    >
      <div className="flex items-start gap-2.5">
        <AvatarBadge initials={msg.initials} tint={msg.tint} avatarUrl={msg.avatarUrl} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="text-[13.5px] font-semibold text-ink">{msg.author}</span>
            <span className="text-[11.5px] text-ink-muted tabular-nums">{msg.time}</span>
          </div>
          <div className="mt-0.5 text-[14px] leading-[1.52] text-ink">
            <ChatMessageContent msg={msg} />
          </div>
          <ChatDeliveryNote msg={msg} />
          {msg.reactions.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              {msg.reactions.map((r) => (
                <span
                  key={r.emoji}
                  className="inline-flex items-center gap-1 rounded-full border border-hairline bg-surface-subtle px-2 py-0.5 text-[11.5px] text-ink-secondary"
                >
                  <span>{r.emoji}</span>
                  <span className="tabular-nums">{r.count}</span>
                </span>
              ))}
            </div>
          )}
          {repliesLabel !== undefined && (
            <button
              type="button"
              onClick={props.onOpenThread}
              className="mt-2 inline-flex cursor-pointer items-center gap-1.5 border-l border-hairline-strong pl-2.5 text-[12px] font-medium text-ink-secondary hover:text-ink"
            >
              {repliesLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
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
    <div className="mb-3 px-2.5 text-[12.5px] text-ink-muted">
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
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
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
        className="mx-auto w-full max-w-[740px] px-9 py-4"
      >
        <div className="mb-3 flex items-center gap-3 text-[11.5px] font-medium text-ink-muted">
          <span className="h-px flex-1 bg-hairline" />
          <span>{formatReceivedDay(item.arrivedAt)}</span>
          <span className="h-px flex-1 bg-hairline" />
        </div>
        {isThread && (
          <EarlierMessagesNote
            channelId={channelId}
            parentId={threadParentId}
            messages={messages}
            revision={revision}
          />
        )}
        <div className="flex flex-col gap-0.5">
          {messages.map((msg) => (
            <InboxChatMessageRow
              key={msg.id}
              msg={msg}
              onOpenThread={() => onOpenChannelStream(channelId, msg.id)}
            />
          ))}
        </div>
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
        draftKey={chatDraftKey(channelId, threadParentId)}
        placeholder={isThread ? "Reply in thread..." : `Message ${item.title}...`}
        lockedAccount={item.account}
        allowSend={allowSend}
        onSend={(body, _recipients, _files, sendId) => onSendMessage(body, sendId)}
      />
    </main>
  );
}
