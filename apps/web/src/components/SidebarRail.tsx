import {
  Bot,
  CalendarDays,
  Hash,
  Inbox,
  Mail,
  MessageSquare,
  PanelLeft,
  SlidersHorizontal,
} from "lucide-react";

import { TIDEWELL_CHANNELS } from "../lib/mockInboxData.ts";
import type { NavSection } from "../lib/workspaceTypes.ts";

interface SidebarCounts {
  readonly inbox: number;
  readonly chats: number;
  readonly calendarPending: number;
  readonly agentsPending: number;
  readonly workMail: number;
  readonly personalMail: number;
}

interface SidebarRailProps {
  readonly activeSection: NavSection;
  readonly counts: SidebarCounts;
  readonly activeChannelId: string;
  readonly onSelectSection: (section: NavSection) => void;
  readonly onSelectChannel: (channelId: string) => void;
  readonly onOpenSettings: () => void;
  readonly onToggleCollapse: () => void;
}

function SidebarChannels({
  activeChannelId,
  activeSection,
  onSelectChannel,
}: {
  readonly activeChannelId: string;
  readonly activeSection: NavSection;
  readonly onSelectChannel: (id: string) => void;
}) {
  return (
    <>
      <div className="mt-6 px-3 pb-1.5 text-[12px] font-medium text-[var(--sidebar-muted)]">
        Tidewell
      </div>
      <div className="ml-3.5 flex flex-col gap-0.5 border-l border-[var(--sidebar-tree)] pl-2">
        {TIDEWELL_CHANNELS.map((ch) => (
          <button
            key={ch.id}
            type="button"
            onClick={() => onSelectChannel(ch.id)}
            className={`airdust-sidebar-item flex h-[28px] cursor-pointer items-center justify-between rounded-[7px] px-2 text-[13px] text-[var(--sidebar-ink)] ${
              activeSection === "chats" && activeChannelId === ch.id
                ? "airdust-sidebar-active font-semibold"
                : ""
            }`}
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Hash size={13} strokeWidth={2.1} className="shrink-0 opacity-70" />
              <span className="truncate">{ch.name}</span>
            </span>
            {ch.unread > 0 && (
              <span className="text-[11.5px] font-medium text-[var(--sidebar-muted)] tabular-nums">
                {ch.unread}
              </span>
            )}
          </button>
        ))}
      </div>
    </>
  );
}

function SectionIcon({ id }: { readonly id: NavSection }) {
  switch (id) {
    case "inbox":
      return <Inbox size={15} strokeWidth={2} />;
    case "chats":
      return <MessageSquare size={15} strokeWidth={2} />;
    case "calendar":
      return <CalendarDays size={15} strokeWidth={2} />;
    case "agents":
      return <Bot size={15} strokeWidth={2} />;
  }
}

function SidebarAccounts({
  workMailCount,
  personalMailCount,
  onSelectInbox,
}: {
  readonly workMailCount: number;
  readonly personalMailCount: number;
  readonly onSelectInbox: () => void;
}) {
  return (
    <>
      <div className="mt-6 px-3 pb-1.5 text-[12px] font-medium text-[var(--sidebar-muted)]">
        Accounts
      </div>
      <div className="flex flex-col gap-0.5">
        {[
          { label: "dirk@tidewell.co", count: workMailCount > 0 ? workMailCount : undefined },
          {
            label: "dirk@stoffberg.dev",
            count: personalMailCount > 0 ? personalMailCount : undefined,
          },
        ].map((acc) => (
          <button
            key={acc.label}
            type="button"
            onClick={onSelectInbox}
            className="airdust-sidebar-item flex h-[29px] cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13px] text-[var(--sidebar-ink)]"
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              <Mail size={14} strokeWidth={2} className="shrink-0 opacity-75" />
              <span className="truncate">{acc.label}</span>
            </span>
            {acc.count !== undefined && (
              <span className="text-[11.5px] text-[var(--sidebar-muted)] tabular-nums">
                {acc.count}
              </span>
            )}
          </button>
        ))}
      </div>
    </>
  );
}

export function SidebarRail({
  activeSection,
  counts,
  activeChannelId,
  onSelectSection,
  onSelectChannel,
  onOpenSettings,
  onToggleCollapse,
}: SidebarRailProps) {
  const navItems: ReadonlyArray<{
    readonly id: NavSection;
    readonly label: string;
    readonly count?: number | undefined;
    readonly urgent?: boolean | undefined;
  }> = [
    { id: "inbox", label: "Inbox", count: counts.inbox > 0 ? counts.inbox : undefined },
    { id: "chats", label: "Chats", count: counts.chats > 0 ? counts.chats : undefined },
    {
      id: "calendar",
      label: "Calendar",
      count: counts.calendarPending > 0 ? counts.calendarPending : undefined,
      urgent: counts.calendarPending > 0,
    },
    {
      id: "agents",
      label: "Agents",
      count: counts.agentsPending > 0 ? counts.agentsPending : undefined,
      urgent: counts.agentsPending > 0,
    },
  ];

  return (
    <aside className="flex h-full w-[208px] shrink-0 flex-col px-2.5 pb-3.5 pl-3 select-none">
      <div className="flex h-[54px] shrink-0 items-center justify-between px-1.5">
        <span className="inline-flex items-center gap-2" aria-hidden>
          <span className="h-3 w-3 rounded-full bg-[#ff5f57] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
          <span className="h-3 w-3 rounded-full bg-[#febc2e] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
          <span className="h-3 w-3 rounded-full bg-[#28c840] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
        </span>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Toggle sidebar"
          className="airdust-press airdust-sidebar-item inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)]"
        >
          <PanelLeft size={16} strokeWidth={2} />
        </button>
      </div>

      <nav className="flex flex-col gap-0.5" aria-label="Primary">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectSection(item.id)}
            className={`airdust-sidebar-item flex h-[30px] cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13.5px] text-[var(--sidebar-ink)] ${
              activeSection === item.id ? "airdust-sidebar-active font-semibold" : "font-normal"
            }`}
          >
            <span className="inline-flex items-center gap-2.5">
              <SectionIcon id={item.id} />
              <span>{item.label}</span>
            </span>
            {item.count !== undefined && (
              <span
                className={`text-[12px] tabular-nums ${
                  item.urgent ? "font-semibold text-accent-deep" : "text-[var(--sidebar-muted)]"
                }`}
              >
                {item.count}
              </span>
            )}
          </button>
        ))}
      </nav>

      <SidebarAccounts
        workMailCount={counts.workMail}
        personalMailCount={counts.personalMail}
        onSelectInbox={() => onSelectSection("inbox")}
      />

      {activeSection !== "chats" && (
        <SidebarChannels
          activeChannelId={activeChannelId}
          activeSection={activeSection}
          onSelectChannel={onSelectChannel}
        />
      )}

      <div className="mt-auto flex items-center justify-between px-1 pt-3">
        <button
          type="button"
          onClick={onOpenSettings}
          className="airdust-press airdust-sidebar-item inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[7px] px-2 text-[12.5px] font-medium text-[var(--sidebar-ink)]"
        >
          <SlidersHorizontal size={14} strokeWidth={2} />
          <span>Settings…</span>
        </button>
      </div>
    </aside>
  );
}
