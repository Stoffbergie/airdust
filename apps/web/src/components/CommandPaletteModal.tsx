import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandItemText,
  CommandList,
} from "@ui-sdk/react/command";
import { CalendarDays, Reply, Search } from "lucide-react";

import { TIDEWELL_CHANNELS } from "../lib/mockChatData.ts";
import type { InboxItem, NavSection } from "../lib/workspaceTypes.ts";
import { AvatarBadge } from "./ui/avatar-badge.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";

interface CommandPaletteModalProps {
  readonly allInboxItems: ReadonlyArray<InboxItem>;
  readonly onClose: () => void;
  readonly onJumpTo: (section: NavSection, inboxId?: string) => void;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCompose: () => void;
}

const ITEM_CLASS =
  "mx-2.5 flex h-[42px] w-[calc(100%-20px)] cursor-pointer items-center justify-between gap-3 rounded-[9px] px-2.5 text-left text-[13.5px] outline-none data-[highlighted]:bg-surface-selected";

function PaletteResultsList({
  allInboxItems,
}: {
  readonly allInboxItems: ReadonlyArray<InboxItem>;
}) {
  return (
    <CommandList className="max-h-[420px] overflow-y-auto pb-2">
      <CommandGroup>
        <CommandGroupLabel className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
          Messages &amp; invites
        </CommandGroupLabel>
        {allInboxItems.map((item) => (
          <CommandItem
            key={item.id}
            value={`item:${item.id}`}
            keywords={[item.sender, item.title, item.account, item.kind]}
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
              <CommandItemText className="shrink-0 font-semibold text-ink">
                {item.sender}
              </CommandItemText>
              <span className="truncate text-ink-muted">{item.title}</span>
            </span>
            <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">{item.time}</span>
          </CommandItem>
        ))}
      </CommandGroup>

      <CommandGroup>
        <CommandGroupLabel className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
          Channels &amp; actions
        </CommandGroupLabel>
        {TIDEWELL_CHANNELS.map((ch) => (
          <CommandItem
            key={ch.id}
            value={`ch:${ch.id}`}
            keywords={[ch.name, ch.topic, "teams", "channel"]}
            className={ITEM_CLASS}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <ChannelEmblem channelId={ch.id} size="sm" />
              <CommandItemText className="shrink-0 font-semibold text-ink">
                {ch.name}
              </CommandItemText>
              <span className="truncate text-ink-muted">{ch.topic}</span>
            </span>
            <span className="shrink-0 text-[12px] text-ink-muted">Tidewell</span>
          </CommandItem>
        ))}
        <CommandItem
          value="act-cal"
          keywords={["calendar", "schedule", "dentist"]}
          className={ITEM_CLASS}
        >
          <span className="inline-flex items-center gap-2.5 text-ink">
            <CalendarDays size={15} className="text-ink-secondary" />
            <span>Open Calendar</span>
          </span>
          <span className="text-[12px] text-ink-muted">Today</span>
        </CommandItem>
        <CommandItem
          value="act-compose"
          keywords={["new", "compose", "reply", "write"]}
          className={ITEM_CLASS}
        >
          <span className="inline-flex items-center gap-2.5 text-ink">
            <Reply size={15} className="text-ink-secondary" />
            <span>New message</span>
          </span>
          <span className="text-[12px] text-ink-muted">⌘N</span>
        </CommandItem>
      </CommandGroup>
    </CommandList>
  );
}

export function CommandPaletteModal({
  allInboxItems,
  onClose,
  onJumpTo,
  onOpenChannel,
  onOpenCompose,
}: CommandPaletteModalProps) {
  const handleAction = (value: string) => {
    if (value.startsWith("item:")) {
      onJumpTo("inbox", value.slice(5));
      onClose();
    } else if (value.startsWith("ch:")) {
      onOpenChannel(value.slice(3));
      onClose();
    } else if (value === "act-cal") {
      onJumpTo("calendar");
      onClose();
    } else if (value === "act-compose") {
      onClose();
      onOpenCompose();
    }
  };

  return (
    <OverlayShell onClose={onClose} title="Search Airdust" align="top" widthClass="w-[640px]">
      <Command onAction={handleAction}>
        <header className="flex h-[54px] items-center gap-3 border-b border-hairline px-5">
          <Search
            size={16}
            strokeWidth={2}
            className="shrink-0 text-ink-muted"
            aria-hidden="true"
          />
          <CommandInput
            aria-label="Search mail, chats, and calendar"
            placeholder="Search mail, chats, and calendar..."
            autoFocus
            className="min-w-0 flex-1 border-0 bg-transparent text-[15.5px] font-medium text-ink outline-none placeholder:text-ink-muted"
          />
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-[5px] border border-hairline-strong bg-surface-subtle px-1.5 py-0.5 text-[11px] text-ink-muted"
          >
            Esc
          </button>
        </header>

        <CommandEmpty className="px-5 py-8 text-center text-[13.5px] text-ink-muted empty:hidden">
          No local matches found
        </CommandEmpty>

        <PaletteResultsList allInboxItems={allInboxItems} />

        <footer className="flex h-10 items-center justify-between border-t border-hairline bg-surface-subtle px-5 text-[12px] text-ink-muted">
          <span>3 local sources · 12 ms</span>
          <span>↑↓ navigate · ↵ open</span>
        </footer>
      </Command>
    </OverlayShell>
  );
}
