import { chatDraftKey } from "../lib/chatDelivery.ts";
import { describeReplies } from "../lib/chatReplyLabel.ts";
import { formatReceivedDay } from "../lib/pastTime.ts";
import { useOpenedConversation } from "../lib/useConversationReading.ts";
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
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly allowSend: boolean;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onOpenChannelStream: (channelId: string) => void;
  readonly onSendMessage: (body: string) => Promise<boolean>;
}

function InboxChatMessageRow(props: {
  readonly msg: ChatEntry;
  readonly channelId: string;
  readonly onOpenChannelStream: (channelId: string) => void;
}) {
  const { msg } = props;
  const repliesLabel = describeReplies(msg);
  return (
    <div
      data-chat-message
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
              onClick={() => props.onOpenChannelStream(props.channelId)}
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

/** Inline chat preview pane inside Unified Inbox matching Doop `02` compact conversation rhythm. */
export function InboxChatPane({
  item,
  messages,
  allowSend,
  onSettle,
  onRestoreToInbox,
  onOpenSnooze,
  onOpenChannelStream,
  onSendMessage,
}: InboxChatPaneProps) {
  const channelId = item.channelId ?? item.sender;
  useOpenedConversation(channelId);
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-6">
        <div className="inline-flex min-w-0 items-center gap-2.5">
          <ChannelEmblem channelId={channelId} size="sm" />
          <span className="truncate text-[14px] font-semibold text-ink">{item.sender}</span>
          <span className="truncate text-[12.5px] text-ink-muted">· {item.account}</span>
        </div>
        <InboxTriageButtons
          item={item}
          onSettle={onSettle}
          onRestoreToInbox={onRestoreToInbox}
          onOpenSnooze={onOpenSnooze}
        />
      </header>

      <ChatScrollArea
        key={channelId}
        channelId={channelId}
        messages={messages}
        isOpened={!item.unread}
        className="mx-auto w-full max-w-[740px] px-9 py-4"
      >
        <div className="mb-3 flex items-center gap-3 text-[11.5px] font-medium text-ink-muted">
          <span className="h-px flex-1 bg-hairline" />
          <span>{formatReceivedDay(item.arrivedAt)}</span>
          <span className="h-px flex-1 bg-hairline" />
        </div>
        <div className="flex flex-col gap-0.5">
          {messages.map((msg) => (
            <InboxChatMessageRow
              key={msg.id}
              msg={msg}
              channelId={channelId}
              onOpenChannelStream={onOpenChannelStream}
            />
          ))}
        </div>
      </ChatScrollArea>

      <LockedComposerBar
        key={item.id}
        draftKey={chatDraftKey(channelId)}
        placeholder={`Message ${item.sender}...`}
        lockedAccount={item.account}
        allowSend={allowSend}
        onSend={onSendMessage}
      />
    </main>
  );
}
