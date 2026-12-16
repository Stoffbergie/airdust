import { Check, Clock, MessageSquare } from "lucide-react";

import type { ChatEntry, InboxItem } from "../lib/workspaceTypes.ts";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { AttachmentChip } from "./ui/attachment-chip.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

interface InboxChatPaneProps {
  readonly item: InboxItem;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly threadReplyCount: number;
  readonly onSettle: (id: string) => void;
  readonly onOpenSnooze: () => void;
  readonly onOpenChannelStream: (channelId: string) => void;
  readonly onSendMessage: (body: string) => void;
}

function InboxChatMessageRow({
  msg,
  threadReplyCount,
  onOpenStream,
}: {
  readonly msg: ChatEntry;
  readonly threadReplyCount: number;
  readonly onOpenStream: () => void;
}) {
  return (
    <div
      className={`rounded-[10px] p-3 transition-colors ${msg.highlighted ? "bg-surface-selected" : ""}`}
    >
      <div className="flex items-start gap-3">
        <AvatarBadge initials={msg.initials} tint={msg.tint} avatarUrl={msg.avatarUrl} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="text-[14px] font-semibold text-ink">{msg.author}</span>
            <span className="text-[12px] text-ink-muted tabular-nums">{msg.time}</span>
          </div>
          <p className="mt-1 text-[14.5px] leading-[1.55] text-ink">{msg.body}</p>
          {msg.attachments !== undefined && msg.attachments.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {msg.attachments.map((file) => (
                <AttachmentChip key={file.id} name={file.name} size={file.size} />
              ))}
            </div>
          )}
          {msg.replyCount !== undefined && (
            <button
              type="button"
              onClick={onOpenStream}
              className="mt-2.5 inline-flex cursor-pointer items-center gap-1.5 border-l border-hairline-strong pl-2.5 text-[12.5px] font-medium text-ink-secondary hover:text-ink"
            >
              {String(threadReplyCount)} replies
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function InboxChatPane({
  item,
  messages,
  threadReplyCount,
  onSettle,
  onOpenSnooze,
  onOpenChannelStream,
  onSendMessage,
}: InboxChatPaneProps) {
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-6">
        <div className="inline-flex items-center gap-2.5">
          <ChannelEmblem channelId={item.channelId ?? item.sender} size="sm" />
          <span className="text-[14px] font-semibold text-ink">{item.sender}</span>
          <span className="text-[12.5px] text-ink-muted">· Tidewell Teams</span>
        </div>
        <div className="inline-flex items-center gap-1">
          <IconTooltip label="Settle">
            <button
              type="button"
              onClick={() => onSettle(item.id)}
              aria-label="Settle"
              className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
            >
              <Check size={16} strokeWidth={2} />
            </button>
          </IconTooltip>
          <IconTooltip label="Snooze">
            <button
              type="button"
              onClick={onOpenSnooze}
              aria-label="Snooze"
              className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
            >
              <Clock size={16} strokeWidth={1.85} />
            </button>
          </IconTooltip>
          <IconTooltip label="Open in Chats">
            <button
              type="button"
              onClick={() => onOpenChannelStream(item.sender)}
              aria-label="Open in Chats"
              className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
            >
              <MessageSquare size={15.5} strokeWidth={1.85} />
            </button>
          </IconTooltip>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[740px] space-y-4 px-10 py-7">
          <div className="text-[12px] font-medium text-ink-muted">Today</div>
          {messages.map((msg) => (
            <InboxChatMessageRow
              key={msg.id}
              msg={msg}
              threadReplyCount={threadReplyCount}
              onOpenStream={() => onOpenChannelStream(item.sender)}
            />
          ))}
        </div>
      </div>

      <LockedComposerBar
        key={item.id}
        placeholder={`Message ${item.sender}...`}
        lockedAccount="Tidewell Teams"
        onSend={onSendMessage}
      />
    </main>
  );
}
