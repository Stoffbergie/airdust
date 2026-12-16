import { MessageSquare, Search } from "lucide-react";
import { useState } from "react";

import { DIRECT_MESSAGES, TIDEWELL_CHANNELS } from "../lib/mockChatData.ts";
import type { ChatEntry, DirectMessageThread } from "../lib/workspaceTypes.ts";
import { ChatListPane } from "./ChatListPane.tsx";
import { ChatThreadDrawer } from "./ChatThreadDrawer.tsx";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { AttachmentChip } from "./ui/attachment-chip.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

interface ChatStreamViewProps {
  readonly activeChannelId: string;
  readonly chatMessagesByKey: Readonly<Record<string, ReadonlyArray<ChatEntry>>>;
  readonly threadReplies: ReadonlyArray<ChatEntry>;
  readonly onSelectChannel: (id: string) => void;
  readonly onSendChatMessage: (conversationKey: string, body: string) => void;
  readonly onAddThreadReply: (body: string) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

function dmToMessages(
  dm: DirectMessageThread,
  extra: ReadonlyArray<ChatEntry>,
): ReadonlyArray<ChatEntry> {
  return [
    {
      id: `${dm.id}-latest`,
      author: dm.name,
      initials: dm.initials,
      tint: dm.tint,
      avatarUrl: dm.avatarUrl,
      time: dm.time,
      body: dm.preview,
    },
    ...extra,
  ];
}

function ChatMessageFeed({
  messages,
  threadReplyCount,
  emptyLabel,
  onOpenThread,
}: {
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly threadReplyCount: number;
  readonly emptyLabel: string;
  readonly onOpenThread: () => void;
}) {
  if (messages.length === 0) {
    return (
      <div className="mx-auto w-full max-w-[720px] px-9 py-10 text-[13.5px] text-ink-muted">
        {emptyLabel}
      </div>
    );
  }
  return (
    <div className="mx-auto flex min-h-full w-full max-w-[720px] flex-col justify-end space-y-4 px-9 py-7">
      <div className="text-[12px] font-medium text-ink-muted">Today</div>
      {messages.map((msg) => (
        <div
          key={msg.id}
          className={`rounded-[10px] p-3 transition-colors ${msg.highlighted ? "bg-surface-selected" : ""}`}
        >
          <div className="flex items-start gap-3">
            <AvatarBadge
              initials={msg.initials}
              tint={msg.tint}
              avatarUrl={msg.avatarUrl}
              size="lg"
            />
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
                  onClick={onOpenThread}
                  className="mt-2.5 inline-flex cursor-pointer items-center border-l border-hairline-strong pl-2.5 text-[12.5px] font-medium text-ink-secondary hover:text-ink"
                >
                  {String(threadReplyCount)} replies
                </button>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function ChatHeaderBar({
  activeDm,
  activeChannelId,
  activeChannelName,
  activeChannelTopic,
  hasThread,
  showThread,
  onOpenSearch,
  onToggleThread,
}: {
  readonly activeDm: DirectMessageThread | null;
  readonly activeChannelId: string;
  readonly activeChannelName: string;
  readonly activeChannelTopic: string;
  readonly hasThread: boolean;
  readonly showThread: boolean;
  readonly onOpenSearch: () => void;
  readonly onToggleThread: () => void;
}) {
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-6">
      <div className="inline-flex min-w-0 items-center gap-2.5">
        {activeDm !== null ? (
          <>
            <AvatarBadge
              initials={activeDm.initials}
              tint={activeDm.tint}
              avatarUrl={activeDm.avatarUrl}
              size="sm"
            />
            <span className="text-[15px] font-semibold text-ink">{activeDm.name}</span>
            <span className="truncate text-[12.5px] text-ink-muted">· Direct message</span>
          </>
        ) : (
          <>
            <ChannelEmblem channelId={activeChannelId} size="sm" />
            <span className="text-[15px] font-semibold text-ink">{activeChannelName}</span>
            <span className="truncate text-[12.5px] text-ink-muted">· {activeChannelTopic}</span>
          </>
        )}
      </div>
      <div className="inline-flex shrink-0 items-center gap-1">
        <IconTooltip label="Search channel" shortcut="⌘K">
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Search channel"
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
          >
            <Search size={15.5} strokeWidth={1.85} />
          </button>
        </IconTooltip>
        {hasThread && (
          <IconTooltip label="Toggle thread">
            <button
              type="button"
              onClick={onToggleThread}
              aria-label="Toggle thread"
              className={`airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] ${
                showThread
                  ? "bg-surface-selected text-ink"
                  : "text-ink-secondary hover:bg-surface-hover hover:text-ink"
              }`}
            >
              <MessageSquare size={15.5} strokeWidth={1.85} />
            </button>
          </IconTooltip>
        )}
      </div>
    </header>
  );
}

export function ChatStreamView({
  activeChannelId,
  chatMessagesByKey,
  threadReplies,
  onSelectChannel,
  onSendChatMessage,
  onAddThreadReply,
  onOpenSearch,
  onOpenCompose,
}: ChatStreamViewProps) {
  const [activeDmId, setActiveDmId] = useState<string | null>(null);
  const [threadOpen, setThreadOpen] = useState(false);

  const activeChannel =
    TIDEWELL_CHANNELS.find((ch) => ch.id === activeChannelId) ?? TIDEWELL_CHANNELS[0];
  const channelId = activeChannel?.id ?? "product-launch";
  const channelName = activeChannel?.name ?? "product-launch";
  const activeDm = DIRECT_MESSAGES.find((dm) => dm.id === activeDmId) ?? null;
  const hasThread = activeDm === null && channelId === "product-launch";
  const showThread = hasThread && threadOpen;
  const conversationKey = activeDm !== null ? activeDm.id : channelId;
  const messages =
    activeDm !== null
      ? dmToMessages(activeDm, chatMessagesByKey[activeDm.id] ?? [])
      : (chatMessagesByKey[channelId] ?? []);
  const placeholder =
    activeDm !== null ? `Message ${activeDm.name}...` : `Message ${channelName}...`;

  return (
    <>
      <ChatListPane
        activeChannelId={channelId}
        activeDmId={activeDmId}
        onSelectChannel={(id) => {
          setActiveDmId(null);
          setThreadOpen(false);
          onSelectChannel(id);
        }}
        onSelectDm={(id) => {
          setActiveDmId(id);
          setThreadOpen(false);
        }}
        onOpenSearch={onOpenSearch}
        onOpenCompose={onOpenCompose}
      />

      <main className="airdust-sheet-canvas flex min-w-0 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col">
          <ChatHeaderBar
            activeDm={activeDm}
            activeChannelId={channelId}
            activeChannelName={channelName}
            activeChannelTopic={activeChannel?.topic ?? ""}
            hasThread={hasThread}
            showThread={showThread}
            onOpenSearch={onOpenSearch}
            onToggleThread={() => setThreadOpen((prev) => !prev)}
          />

          <div className="flex-1 overflow-y-auto">
            <ChatMessageFeed
              messages={messages}
              threadReplyCount={threadReplies.length}
              emptyLabel={`No new messages in ${channelName} yet.`}
              onOpenThread={() => setThreadOpen(true)}
            />
          </div>

          <div className={showThread ? "opacity-65" : ""}>
            <LockedComposerBar
              key={conversationKey}
              placeholder={placeholder}
              lockedAccount="Tidewell Teams"
              onSend={(body) => onSendChatMessage(conversationKey, body)}
            />
          </div>
        </div>

        {showThread && (
          <ChatThreadDrawer
            replies={threadReplies}
            onAddReply={onAddThreadReply}
            onClose={() => setThreadOpen(false)}
          />
        )}
      </main>
    </>
  );
}
