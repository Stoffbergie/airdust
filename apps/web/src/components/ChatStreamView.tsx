import { Hash, MessageSquare, Search } from "lucide-react";
import { useState } from "react";

import { CHANNEL_MESSAGES, DIRECT_MESSAGES, TIDEWELL_CHANNELS } from "../lib/mockInboxData.ts";
import type { ChatEntry, DirectMessageThread } from "../lib/workspaceTypes.ts";
import { ChatThreadDrawer } from "./ChatThreadDrawer.tsx";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

interface ChatStreamViewProps {
  readonly activeChannelId: string;
  readonly onSelectChannel: (id: string) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

function ChatListPane({
  activeChannelId,
  activeDmId,
  onSelectChannel,
  onSelectDm,
  onOpenSearch,
  onOpenCompose,
}: {
  readonly activeChannelId: string;
  readonly activeDmId: string | null;
  readonly onSelectChannel: (id: string) => void;
  readonly onSelectDm: (id: string) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}) {
  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden rounded-[14px]">
      <ListHeaderBar
        title="Chats"
        count={2}
        onOpenSearch={onOpenSearch}
        onOpenCompose={onOpenCompose}
      />
      <div className="flex flex-1 flex-col overflow-y-auto px-2 pb-3">
        <div className="px-3 pb-1 text-[11.5px] font-medium text-ink-muted">Tidewell</div>
        <div className="flex flex-col gap-0.5">
          {TIDEWELL_CHANNELS.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => onSelectChannel(ch.id)}
              className={`airdust-row flex h-[30px] cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13.5px] text-ink ${
                activeDmId === null && ch.id === activeChannelId
                  ? "bg-surface-selected font-semibold"
                  : "font-normal"
              }`}
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                <Hash size={13.5} strokeWidth={2.1} className="shrink-0 text-ink-muted" />
                <span className="truncate">{ch.name}</span>
              </span>
              {ch.unread > 0 && (
                <span className="text-[11.5px] font-medium text-ink-muted tabular-nums">
                  {ch.unread}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="mt-5 px-3 pb-1 text-[11.5px] font-medium text-ink-muted">
          Direct messages
        </div>
        <div className="flex flex-col gap-0.5">
          {DIRECT_MESSAGES.map((dm) => (
            <button
              key={dm.id}
              type="button"
              onClick={() => onSelectDm(dm.id)}
              className={`airdust-row flex h-[32px] cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2.5 text-left ${
                activeDmId === dm.id ? "bg-surface-selected font-semibold" : ""
              }`}
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                <AvatarBadge initials={dm.initials} tint={dm.tint} size="sm" />
                <span className="truncate text-[13px] text-ink">{dm.name}</span>
              </span>
              <span className="shrink-0 text-[11px] text-ink-muted tabular-nums">{dm.time}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function dmToMessages(dm: DirectMessageThread): ReadonlyArray<ChatEntry> {
  return [
    {
      id: `${dm.id}-latest`,
      author: dm.name,
      initials: dm.initials,
      tint: dm.tint,
      time: dm.time,
      body: dm.preview,
    },
  ];
}

function ChatMessageFeed({
  messages,
  emptyLabel,
  onOpenThread,
}: {
  readonly messages: ReadonlyArray<ChatEntry>;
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
    <div className="mx-auto w-full max-w-[720px] space-y-5 px-9 py-7">
      <div className="text-[12px] font-medium text-ink-muted">Recent</div>
      {messages.map((msg) => (
        <div
          key={msg.id}
          className={`rounded-[10px] p-3 ${msg.highlighted ? "bg-surface-selected" : ""}`}
        >
          <div className="flex items-start gap-3">
            <AvatarBadge initials={msg.initials} tint={msg.tint} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="text-[14px] font-semibold text-ink">{msg.author}</span>
                <span className="text-[12px] text-ink-muted tabular-nums">{msg.time}</span>
              </div>
              <p className="mt-1 text-[14.5px] leading-[1.55] text-ink">{msg.body}</p>
              {msg.replyCount !== undefined && (
                <button
                  type="button"
                  onClick={onOpenThread}
                  className="mt-2.5 inline-flex cursor-pointer items-center border-l border-hairline-strong pl-2.5 text-[12.5px] font-medium text-accent-deep hover:underline"
                >
                  {msg.replyCount} replies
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
  activeChannelName,
  activeChannelTopic,
  hasThread,
  showThread,
  onOpenSearch,
  onToggleThread,
}: {
  readonly activeDm: DirectMessageThread | null;
  readonly activeChannelName: string;
  readonly activeChannelTopic: string;
  readonly hasThread: boolean;
  readonly showThread: boolean;
  readonly onOpenSearch: () => void;
  readonly onToggleThread: () => void;
}) {
  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline pr-5 pl-7">
      <div className="inline-flex min-w-0 items-center gap-2">
        {activeDm !== null ? (
          <>
            <AvatarBadge initials={activeDm.initials} tint={activeDm.tint} size="sm" />
            <span className="text-[15px] font-semibold text-ink">{activeDm.name}</span>
            <span className="truncate text-[12.5px] text-ink-muted">· Direct message</span>
          </>
        ) : (
          <>
            <Hash size={15} strokeWidth={2.1} className="shrink-0 text-ink-muted" />
            <span className="text-[15px] font-semibold text-ink">{activeChannelName}</span>
            <span className="truncate text-[12.5px] text-ink-muted">· {activeChannelTopic}</span>
          </>
        )}
      </div>
      <div className="inline-flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onOpenSearch}
          title="Search channel"
          aria-label="Search channel"
          className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
        >
          <Search size={16} strokeWidth={2} />
        </button>
        {hasThread && (
          <button
            type="button"
            onClick={onToggleThread}
            title="Toggle thread"
            aria-label="Toggle thread"
            className={`airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] ${
              showThread
                ? "bg-surface-selected text-ink"
                : "text-ink-secondary hover:bg-surface-hover hover:text-ink"
            }`}
          >
            <MessageSquare size={16} strokeWidth={2} />
          </button>
        )}
      </div>
    </header>
  );
}

export function ChatStreamView({
  activeChannelId,
  onSelectChannel,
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
  const messages = activeDm !== null ? dmToMessages(activeDm) : (CHANNEL_MESSAGES[channelId] ?? []);
  const conversationKey = activeDm !== null ? activeDm.id : channelId;
  const placeholder =
    activeDm !== null ? `Message ${activeDm.name}...` : `Message #${channelName}...`;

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

      <main className="airdust-sheet-canvas flex min-w-0 overflow-hidden rounded-[14px]">
        <div className="flex min-w-0 flex-1 flex-col">
          <ChatHeaderBar
            activeDm={activeDm}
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
              emptyLabel={`No new messages in #${channelName} yet.`}
              onOpenThread={() => setThreadOpen(true)}
            />
          </div>

          <div className={showThread ? "opacity-65" : ""}>
            <LockedComposerBar
              key={conversationKey}
              placeholder={placeholder}
              lockedAccount="Tidewell Teams"
            />
          </div>
        </div>

        {showThread && <ChatThreadDrawer onClose={() => setThreadOpen(false)} />}
      </main>
    </>
  );
}
