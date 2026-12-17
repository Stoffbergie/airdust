import {
  CalendarDays,
  CheckSquare,
  FileText,
  Inbox,
  MessageSquare,
  PanelLeft,
  Settings,
  Sparkles,
} from "lucide-react";

import { isDesktopHost } from "../lib/desktopHost.ts";
import type { NavSection } from "../lib/workspaceTypes.ts";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

const COLLAPSED_NAV: ReadonlyArray<{ readonly id: NavSection; readonly label: string }> = [
  { id: "inbox", label: "Inbox" },
  { id: "chats", label: "Chats" },
  { id: "calendar", label: "Calendar" },
  { id: "agents", label: "Agents" },
];

function CollapsedNavIcon({ id }: { readonly id: NavSection }) {
  switch (id) {
    case "inbox":
      return <Inbox size={15.5} strokeWidth={1.9} />;
    case "chats":
      return <MessageSquare size={15.5} strokeWidth={1.9} />;
    case "calendar":
      return <CalendarDays size={15.5} strokeWidth={1.9} />;
    case "notes":
      return <FileText size={15.5} strokeWidth={1.9} />;
    case "reminders":
      return <CheckSquare size={15.5} strokeWidth={1.9} />;
    case "agents":
      return <Sparkles size={15.5} strokeWidth={1.9} />;
  }
}

/** Narrow icon-only sidebar rail rendered when the full sidebar is collapsed. */
export function CollapsedSidebarRail(props: {
  readonly activeSection: NavSection;
  readonly showNotesSection?: boolean | undefined;
  readonly showRemindersSection?: boolean | undefined;
  readonly onExpand: () => void;
  readonly onSelectSection: (section: NavSection) => void;
  readonly onOpenSettings: () => void;
}) {
  const padClass = isDesktopHost() ? "pt-[54px] pb-3" : "py-3";
  const items: ReadonlyArray<{ readonly id: NavSection; readonly label: string }> = [
    ...COLLAPSED_NAV.slice(0, 3),
    ...(props.showNotesSection ? [{ id: "notes" as const, label: "Notes" }] : []),
    ...(props.showRemindersSection ? [{ id: "reminders" as const, label: "Reminders" }] : []),
    { id: "agents", label: "Agents" },
  ];
  return (
    <div
      className={`airdust-sidebar airdust-drag-region flex h-full flex-col items-center justify-between ${padClass}`}
    >
      <div className="airdust-no-drag flex flex-col items-center gap-1.5">
        <IconTooltip label="Expand sidebar">
          <button
            type="button"
            onClick={props.onExpand}
            aria-label="Expand sidebar"
            className="airdust-sidebar-item inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)] hover:text-ink"
          >
            <PanelLeft size={15} strokeWidth={1.9} />
          </button>
        </IconTooltip>
        <div className="my-1.5 h-px w-5 bg-hairline" aria-hidden="true" />
        <nav className="flex flex-col items-center gap-1" aria-label="Primary">
          {items.map((item) => (
            <IconTooltip key={item.id} label={item.label}>
              <button
                type="button"
                onClick={() => props.onSelectSection(item.id)}
                aria-label={item.label}
                className={`airdust-sidebar-item inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] ${
                  props.activeSection === item.id
                    ? "airdust-sidebar-active text-[var(--sidebar-ink-active)]"
                    : "text-[var(--sidebar-ink)]"
                }`}
              >
                <CollapsedNavIcon id={item.id} />
              </button>
            </IconTooltip>
          ))}
        </nav>
      </div>
      <div className="airdust-no-drag">
        <IconTooltip label="Settings">
          <button
            type="button"
            onClick={props.onOpenSettings}
            aria-label="Settings"
            className="airdust-sidebar-item inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)] hover:text-ink"
          >
            <Settings size={15} strokeWidth={1.85} />
          </button>
        </IconTooltip>
      </div>
    </div>
  );
}
