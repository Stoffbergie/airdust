import { CalendarDays, SquarePen } from "lucide-react";

import type { ChatChannel, InboxItem, NavSection } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";

const ITEM_CLASS =
  "mx-2.5 flex h-[44px] w-[calc(100%-20px)] cursor-pointer items-center justify-between gap-3 rounded-[9px] px-2.5 text-left text-[13.5px] transition-colors";

function DefaultInboxGroup(props: {
  readonly items: ReadonlyArray<InboxItem>;
  readonly activeIndex: number;
  readonly onHoverIndex: (idx: number) => void;
  readonly onJumpTo: (section: NavSection, inboxId?: string) => void;
  readonly onClose: () => void;
}) {
  if (props.items.length === 0) return null;
  return (
    <>
      <div className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
        Recent messages &amp; invites
      </div>
      {props.items.map((item, idx) => (
        <button
          key={item.id}
          type="button"
          data-palette-active={props.activeIndex === idx ? "true" : undefined}
          onMouseEnter={() => props.onHoverIndex(idx)}
          onClick={() => {
            props.onJumpTo("inbox", item.id);
            props.onClose();
          }}
          className={`${ITEM_CLASS} ${props.activeIndex === idx ? "bg-surface-selected" : ""}`}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <AvatarBadge
              kind={item.kind}
              initials={item.initials}
              tint={item.tint}
              avatarUrl={item.avatarUrl}
              senderEmail={item.senderEmail}
              channelId={item.channelId}
              size="sm"
            />
            <span className="shrink-0 font-semibold text-ink">{item.sender}</span>
            <span className="truncate text-ink-muted">{item.title}</span>
          </span>
          <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">{item.time}</span>
        </button>
      ))}
    </>
  );
}

/** Default empty-query quick jumps with full keyboard selection highlight. */
export function CommandPaletteDefaults(props: {
  readonly allInboxItems: ReadonlyArray<InboxItem>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly activeIndex: number;
  readonly onHoverIndex: (idx: number) => void;
  readonly onJumpTo: (section: NavSection, inboxId?: string, channelId?: string) => void;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCompose: () => void;
  readonly onClose: () => void;
}) {
  const recentItems = props.allInboxItems.slice(0, 6);
  const recentChannels = props.channels.slice(0, 4);
  const channelsStart = recentItems.length;
  const calendarIdx = channelsStart + recentChannels.length;
  const composeIdx = calendarIdx + 1;

  return (
    <>
      <DefaultInboxGroup
        items={recentItems}
        activeIndex={props.activeIndex}
        onHoverIndex={props.onHoverIndex}
        onJumpTo={props.onJumpTo}
        onClose={props.onClose}
      />
      <div className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
        Channels &amp; actions
      </div>
      {recentChannels.map((ch, i) => {
        const idx = channelsStart + i;
        return (
          <button
            key={ch.id}
            type="button"
            data-palette-active={props.activeIndex === idx ? "true" : undefined}
            onMouseEnter={() => props.onHoverIndex(idx)}
            onClick={() => {
              props.onOpenChannel(ch.id);
              props.onClose();
            }}
            className={`${ITEM_CLASS} ${props.activeIndex === idx ? "bg-surface-selected" : ""}`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <ChannelEmblem channelId={ch.id} size="sm" />
              <span className="shrink-0 font-semibold text-ink">{ch.name}</span>
              <span className="truncate text-ink-muted">{ch.topic}</span>
            </span>
            <span className="shrink-0 text-[12px] text-ink-muted">{ch.workspaceName}</span>
          </button>
        );
      })}
      <button
        type="button"
        data-palette-active={props.activeIndex === calendarIdx ? "true" : undefined}
        onMouseEnter={() => props.onHoverIndex(calendarIdx)}
        onClick={() => {
          props.onJumpTo("calendar");
          props.onClose();
        }}
        className={`${ITEM_CLASS} ${props.activeIndex === calendarIdx ? "bg-surface-selected" : ""}`}
      >
        <span className="inline-flex items-center gap-2.5 text-ink">
          <CalendarDays size={15} className="text-ink-secondary" />
          <span>Open Calendar</span>
        </span>
        <span className="text-[12px] text-ink-muted">View</span>
      </button>
      <button
        type="button"
        data-palette-active={props.activeIndex === composeIdx ? "true" : undefined}
        onMouseEnter={() => props.onHoverIndex(composeIdx)}
        onClick={() => {
          props.onClose();
          props.onOpenCompose();
        }}
        className={`${ITEM_CLASS} ${props.activeIndex === composeIdx ? "bg-surface-selected" : ""}`}
      >
        <span className="inline-flex items-center gap-2.5 text-ink">
          <SquarePen size={15} className="text-ink-secondary" />
          <span>New email</span>
        </span>
        <span className="text-[12px] text-ink-muted">⌘N</span>
      </button>
    </>
  );
}
