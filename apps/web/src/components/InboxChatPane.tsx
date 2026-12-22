import { Check, Clock } from "lucide-react";

import { formatReceivedDay } from "../lib/pastTime.ts";
import { useOpenedConversation } from "../lib/useConversationReading.ts";
import type { ChatEntry, InboxItem } from "../lib/workspaceTypes.ts";
import { ChatMessageContent } from "./ChatMessageContent.tsx";
import { ChatScrollArea } from "./ChatScrollArea.tsx";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

interface InboxChatPaneProps {
  readonly item: InboxItem;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly allowSend: boolean;
  readonly onSettle: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onOpenChannelStream: (channelId: string) => void;
  readonly onSendMessage: (body: string) => Promise<boolean>;
}

const TOOLBAR_BTN =
  "airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink";

function InboxChatMessageRow(props: {
  readonly msg: ChatEntry;
  readonly channelId: string;
  readonly onOpenChannelStream: (channelId: string) => void;
}) {
  const { msg } = props;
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
          {msg.replyCount > 0 && (
            <button
              type="button"
              onClick={() => props.onOpenChannelStream(props.channelId)}
              className="mt-2 inline-flex cursor-pointer items-center gap-1.5 border-l border-hairline-strong pl-2.5 text-[12px] font-medium text-ink-secondary hover:text-ink"
            >
              {String(msg.replyCount)} replies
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
        <div className="inline-flex shrink-0 items-center gap-1">
          <IconTooltip label="Settle">
            <button
              type="button"
              onClick={() => onSettle(item.id)}
              aria-label="Settle"
              className={TOOLBAR_BTN}
            >
              <Check size={16} strokeWidth={2} />
            </button>
          </IconTooltip>
          <IconTooltip label="Snooze">
            <button
              type="button"
              onClick={onOpenSnooze}
              aria-label="Snooze"
              className={TOOLBAR_BTN}
            >
              <Clock size={16} strokeWidth={1.85} />
            </button>
          </IconTooltip>
        </div>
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
        placeholder={`Message ${item.sender}...`}
        lockedAccount={item.account}
        allowSend={allowSend}
        onSend={onSendMessage}
      />
    </main>
  );
}
