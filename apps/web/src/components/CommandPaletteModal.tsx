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
import { CalendarDays, FileText, Hash, Reply, Search } from "lucide-react";

import type { NavSection } from "../lib/workspaceTypes.ts";
import { OverlayShell } from "./ui/overlay-shell.tsx";

interface CommandPaletteModalProps {
  readonly onClose: () => void;
  readonly onJumpTo: (section: NavSection, inboxId?: string) => void;
  readonly onOpenCompose: () => void;
}

const MATCH_ITEMS = [
  {
    value: "best-mail",
    group: "Best match",
    kind: "mail" as const,
    badge: "AK",
    title: "Q4 board deck: runway table updated",
    meta: "Annelie Kruger · dirk@tidewell.co",
    right: "09:42",
    keywords: ["board deck", "annelie", "runway", "q4", "mail"],
  },
  {
    value: "rel-chat",
    group: "Related messages & meetings",
    kind: "channel" as const,
    title: "product-launch",
    meta: "Annelie: “Let me know once slide 6 looks right”",
    right: "09:18",
    keywords: ["board deck", "slide 6", "annelie", "teams", "chat"],
  },
  {
    value: "rel-cal",
    group: "Related messages & meetings",
    kind: "calendar" as const,
    title: "Q4 runway sign-off",
    meta: "With Annelie Kruger · 30 min",
    right: "Today 14:00",
    keywords: ["board deck", "runway", "meeting", "calendar"],
  },
];

const ITEM_CLASS =
  "mx-2.5 flex h-[42px] w-[calc(100%-20px)] cursor-pointer items-center justify-between gap-3 rounded-[9px] px-2.5 text-left text-[13.5px] outline-none data-[highlighted]:bg-surface-selected";

function CommandResultRow({ item }: { readonly item: (typeof MATCH_ITEMS)[number] }) {
  return (
    <CommandItem value={item.value} keywords={item.keywords} className={ITEM_CLASS}>
      <span className="flex min-w-0 items-center gap-2.5">
        <span className="inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-surface-sunk text-[10.5px] font-semibold text-ink-secondary">
          {item.kind === "mail" && item.badge}
          {item.kind === "channel" && <Hash size={13} strokeWidth={2.1} aria-hidden="true" />}
          {item.kind === "calendar" && (
            <CalendarDays size={13} strokeWidth={2} aria-hidden="true" />
          )}
        </span>
        <CommandItemText className="shrink-0 font-semibold text-ink">{item.title}</CommandItemText>
        <span className="truncate text-ink-muted">{item.meta}</span>
      </span>
      <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">{item.right}</span>
    </CommandItem>
  );
}

function CommandActionsGroup() {
  return (
    <CommandGroup>
      <CommandGroupLabel className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
        Actions for Q4 board deck
      </CommandGroupLabel>
      <CommandItem
        value="act-reply"
        keywords={["board deck", "reply", "annelie"]}
        className={ITEM_CLASS}
      >
        <span className="inline-flex items-center gap-2.5 text-ink">
          <span className="inline-flex h-[26px] w-[26px] items-center justify-center rounded-full bg-surface-sunk text-ink-secondary">
            <Reply size={13} strokeWidth={2} aria-hidden="true" />
          </span>
          <span>Reply to Annelie Kruger</span>
        </span>
        <span className="text-[12px] text-ink-muted">dirk@tidewell.co</span>
      </CommandItem>
      <CommandItem
        value="act-pdf"
        keywords={["board deck", "pdf", "attachment", "open"]}
        className={ITEM_CLASS}
      >
        <span className="inline-flex items-center gap-2.5 text-ink">
          <span className="inline-flex h-[26px] w-[26px] items-center justify-center rounded-full bg-surface-sunk text-ink-secondary">
            <FileText size={13} strokeWidth={2} aria-hidden="true" />
          </span>
          <span>Open Q4-board-deck-v4.pdf</span>
        </span>
        <span className="text-[12px] text-ink-muted">1.8 MB</span>
      </CommandItem>
    </CommandGroup>
  );
}

export function CommandPaletteModal({
  onClose,
  onJumpTo,
  onOpenCompose,
}: CommandPaletteModalProps) {
  const handleAction = (value: string) => {
    if (value === "best-mail" || value === "act-pdf") {
      onJumpTo("inbox", "mail-annelie");
      onClose();
    } else if (value === "rel-chat") {
      onJumpTo("chats");
      onClose();
    } else if (value === "rel-cal") {
      onJumpTo("calendar");
      onClose();
    } else if (value === "act-reply") {
      onClose();
      onOpenCompose();
    }
  };

  return (
    <OverlayShell onClose={onClose} title="Search Airdust" align="top" widthClass="w-[640px]">
      <Command defaultQuery="board deck" onAction={handleAction}>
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

        <CommandList className="pb-2">
          <CommandGroup>
            <CommandGroupLabel className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
              Best match
            </CommandGroupLabel>
            {MATCH_ITEMS.filter((item) => item.group === "Best match").map((item) => (
              <CommandResultRow key={item.value} item={item} />
            ))}
          </CommandGroup>

          <CommandGroup>
            <CommandGroupLabel className="px-5 pt-2.5 pb-1 text-[11.5px] font-medium text-ink-muted">
              Related messages &amp; meetings
            </CommandGroupLabel>
            {MATCH_ITEMS.filter((item) => item.group !== "Best match").map((item) => (
              <CommandResultRow key={item.value} item={item} />
            ))}
          </CommandGroup>

          <CommandActionsGroup />
        </CommandList>

        <footer className="flex h-10 items-center justify-between border-t border-hairline bg-surface-subtle px-5 text-[12px] text-ink-muted">
          <span>3 local sources · 12 ms</span>
          <span>↑↓ navigate · ↵ open</span>
        </footer>
      </Command>
    </OverlayShell>
  );
}
