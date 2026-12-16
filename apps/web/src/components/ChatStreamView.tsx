import { Hash, MessageSquare, Search, X } from "lucide-react";
import { useState } from "react";

import {
  DIRECT_MESSAGES,
  LAUNCH_CHANNEL_MESSAGES,
  LAUNCH_THREAD_REPLIES,
  TIDEWELL_CHANNELS,
} from "../lib/mockInboxData.ts";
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
  onSelectChannel,
  onSelectDm,
  onOpenSearch,
  onOpenCompose,
}: {
  readonly activeChannelId: string;
  readonly onSelectChannel: (id: string) => void;
  readonly onSelectDm: () => void;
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
                ch.id === activeChannelId ? "bg-surface-selected font-semibold" : "font-normal"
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
              onClick={onSelectDm}
              className="airdust-row flex h-[32px] cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2.5 text-left"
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

function ThreadDrawer({ onClose }: { readonly onClose: () => void }) {
  return (
    <aside className="flex w-[320px] shrink-0 flex-col border-l border-hairline bg-surface-subtle">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-5">
        <span className="text-[14px] font-semibold text-ink">Thread · 2 replies</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close thread"
          className="airdust-press inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-ink-secondary hover:bg-surface-hover hover:text-ink"
        >
          <X size={15} strokeWidth={2} />
        </button>
      </header>
      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {LAUNCH_THREAD_REPLIES.map((reply) => (
          <div key={reply.id} className="flex items-start gap-2.5">
            <AvatarBadge initials={reply.initials} tint={reply.tint} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="text-[13px] font-semibold text-ink">{reply.author}</span>
                <span className="text-[11.5px] text-ink-muted tabular-nums">{reply.time}</span>
              </div>
              <p className="mt-0.5 text-[13.5px] leading-[1.5] text-ink-secondary">{reply.body}</p>
            </div>
          </div>
        ))}
      </div>
      <div className="border-t border-hairline p-3.5">
        <input
          type="text"
          aria-label="Reply in thread"
          placeholder="Reply in thread..."
          className="w-full rounded-[9px] border border-hairline-strong bg-[var(--sheet-canvas)] px-3 py-2 text-[13px] text-ink outline-none focus:border-accent"
        />
      </div>
    </aside>
  );
}

export function ChatStreamView({
  activeChannelId,
  onSelectChannel,
  onOpenSearch,
  onOpenCompose,
}: ChatStreamViewProps) {
  const [threadOpen, setThreadOpen] = useState(false);
  const activeChannel =
    TIDEWELL_CHANNELS.find((ch) => ch.id === activeChannelId) ?? TIDEWELL_CHANNELS[0];

  return (
    <>
      <ChatListPane
        activeChannelId={activeChannel?.id ?? "product-launch"}
        onSelectChannel={onSelectChannel}
        onSelectDm={() => setThreadOpen(false)}
        onOpenSearch={onOpenSearch}
        onOpenCompose={onOpenCompose}
      />

      <main className="airdust-sheet-canvas flex min-w-0 overflow-hidden rounded-[14px]">
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline pr-5 pl-7">
            <div className="inline-flex min-w-0 items-center gap-2">
              <Hash size={15} strokeWidth={2.1} className="shrink-0 text-ink-muted" />
              <span className="text-[15px] font-semibold text-ink">{activeChannel?.name}</span>
              <span className="truncate text-[12.5px] text-ink-muted">
                · {activeChannel?.topic}
              </span>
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
              <button
                type="button"
                onClick={() => setThreadOpen((prev) => !prev)}
                title="Toggle thread"
                aria-label="Toggle thread"
                className={`airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] ${
                  threadOpen
                    ? "bg-surface-selected text-ink"
                    : "text-ink-secondary hover:bg-surface-hover hover:text-ink"
                }`}
              >
                <MessageSquare size={16} strokeWidth={2} />
              </button>
            </div>
          </header>

          <div className="flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-[720px] space-y-5 px-9 py-7">
              <div className="text-[12px] font-medium text-ink-muted">Today</div>
              {LAUNCH_CHANNEL_MESSAGES.map((msg) => (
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
                          onClick={() => setThreadOpen(true)}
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
          </div>

          <div className={threadOpen ? "opacity-65" : ""}>
            <LockedComposerBar
              placeholder={`Message #${activeChannel?.name ?? "product-launch"}...`}
              lockedAccount="Tidewell Teams"
            />
          </div>
        </div>

        {threadOpen && <ThreadDrawer onClose={() => setThreadOpen(false)} />}
      </main>
    </>
  );
}
