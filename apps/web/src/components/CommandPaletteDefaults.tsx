import { CalendarDays, Reply } from "lucide-react";

import type { ChatChannel, InboxItem, NavSection } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";

const ITEM_CLASS =
  "mx-2.5 flex h-[44px] w-[calc(100%-20px)] cursor-pointer items-center justify-between gap-3 rounded-[9px] px-2.5 text-left text-[13.5px] hover:bg-surface-selected";

/** Default empty-query quick jumps for the `⌘K` Command Palette. */
export function CommandPaletteDefaults(props: {
  readonly allInboxItems: ReadonlyArray<InboxItem>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly onJumpTo: (section: NavSection, inboxId?: string, channelId?: string) => void;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCompose: () => void;
  readonly onClose: () => void;
}) {
  return (
    <>
      <div className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
        Recent messages &amp; invites
      </div>
      {props.allInboxItems.slice(0, 6).map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => {
            props.onJumpTo("inbox", item.id);
            props.onClose();
          }}
          className={ITEM_CLASS}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <AvatarBadge
              kind={item.kind}
              initials={item.initials}
              tint={item.tint}
              avatarUrl={item.avatarUrl}
              channelId={item.channelId}
              size="sm"
            />
            <span className="shrink-0 font-semibold text-ink">{item.sender}</span>
            <span className="truncate text-ink-muted">{item.title}</span>
          </span>
          <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">{item.time}</span>
        </button>
      ))}
      <div className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
        Channels &amp; actions
      </div>
      {props.channels.slice(0, 4).map((ch) => (
        <button
          key={ch.id}
          type="button"
          onClick={() => {
            props.onOpenChannel(ch.id);
            props.onClose();
          }}
          className={ITEM_CLASS}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <ChannelEmblem channelId={ch.id} size="sm" />
            <span className="shrink-0 font-semibold text-ink">{ch.name}</span>
            <span className="truncate text-ink-muted">{ch.topic}</span>
          </span>
          <span className="shrink-0 text-[12px] text-ink-muted">{ch.workspaceName}</span>
        </button>
      ))}
      <button
        type="button"
        onClick={() => {
          props.onJumpTo("calendar");
          props.onClose();
        }}
        className={ITEM_CLASS}
      >
        <span className="inline-flex items-center gap-2.5 text-ink">
          <CalendarDays size={15} className="text-ink-secondary" />
          <span>Open Calendar</span>
        </span>
        <span className="text-[12px] text-ink-muted">Today</span>
      </button>
      <button
        type="button"
        onClick={() => {
          props.onClose();
          props.onOpenCompose();
        }}
        className={ITEM_CLASS}
      >
        <span className="inline-flex items-center gap-2.5 text-ink">
          <Reply size={15} className="text-ink-secondary" />
          <span>New message</span>
        </span>
        <span className="text-[12px] text-ink-muted">⌘N</span>
      </button>
    </>
  );
}
