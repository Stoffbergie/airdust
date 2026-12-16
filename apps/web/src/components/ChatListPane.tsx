import { DIRECT_MESSAGES, TIDEWELL_CHANNELS } from "../lib/mockChatData.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";

interface ChatListPaneProps {
  readonly activeChannelId: string;
  readonly activeDmId: string | null;
  readonly onSelectChannel: (id: string) => void;
  readonly onSelectDm: (id: string) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

export function ChatListPane({
  activeChannelId,
  activeDmId,
  onSelectChannel,
  onSelectDm,
  onOpenSearch,
  onOpenCompose,
}: ChatListPaneProps) {
  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
      <ListHeaderBar
        title="Chats"
        count={2}
        onOpenSearch={onOpenSearch}
        onOpenCompose={onOpenCompose}
      />
      <div className="flex flex-1 flex-col overflow-y-auto px-2 py-2.5">
        <div className="px-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">Tidewell</div>
        <div className="flex flex-col gap-0.5">
          {TIDEWELL_CHANNELS.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => onSelectChannel(ch.id)}
              className={`airdust-row flex h-[31px] cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13.5px] text-ink ${
                activeDmId === null && ch.id === activeChannelId
                  ? "bg-surface-selected font-semibold"
                  : "font-normal"
              }`}
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                <ChannelEmblem channelId={ch.id} size="sm" />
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

        <div className="mt-5 px-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
          Direct messages
        </div>
        <div className="flex flex-col gap-0.5">
          {DIRECT_MESSAGES.map((dm) => (
            <button
              key={dm.id}
              type="button"
              onClick={() => onSelectDm(dm.id)}
              className={`airdust-row flex h-[34px] cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2.5 text-left ${
                activeDmId === dm.id ? "bg-surface-selected font-semibold" : ""
              }`}
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                <AvatarBadge
                  initials={dm.initials}
                  tint={dm.tint}
                  avatarUrl={dm.avatarUrl}
                  size="sm"
                />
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
