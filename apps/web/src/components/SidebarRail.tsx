import {
  Briefcase,
  CalendarDays,
  Inbox,
  MessageSquare,
  PanelLeft,
  Settings,
  Sparkles,
  User,
} from "lucide-react";

import { TIDEWELL_CHANNELS } from "../lib/mockChatData.ts";
import type { NavSection } from "../lib/workspaceTypes.ts";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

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
  readonly activeAccountFilter: string | null;
  readonly counts: SidebarCounts;
  readonly activeChannelId: string;
  readonly onSelectSection: (section: NavSection) => void;
  readonly onSelectAccount: (account: string) => void;
  readonly onSelectChannel: (channelId: string) => void;
  readonly onOpenSettings: () => void;
  readonly onToggleCollapse: () => void;
}

function SidebarTopBar({
  onOpenSettings,
  onToggleCollapse,
}: {
  readonly onOpenSettings: () => void;
  readonly onToggleCollapse: () => void;
}) {
  return (
    <div className="flex h-[54px] shrink-0 items-center justify-between px-1.5">
      <span className="inline-flex items-center gap-2" aria-hidden="true">
        <span className="h-3 w-3 rounded-full bg-[var(--tl-red)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
        <span className="h-3 w-3 rounded-full bg-[var(--tl-yellow)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
        <span className="h-3 w-3 rounded-full bg-[var(--tl-green)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
      </span>
      <span className="inline-flex items-center gap-0.5">
        <IconTooltip label="Settings">
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Settings"
            className="airdust-press airdust-sidebar-item inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)] hover:text-ink"
          >
            <Settings size={15} strokeWidth={1.85} />
          </button>
        </IconTooltip>
        <IconTooltip label="Collapse sidebar">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Collapse sidebar"
            className="airdust-press airdust-sidebar-item inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)] hover:text-ink"
          >
            <PanelLeft size={15} strokeWidth={1.85} />
          </button>
        </IconTooltip>
      </span>
    </div>
  );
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
      <div className="mt-6 px-2.5 pb-1.5 text-[11.5px] font-medium text-[var(--sidebar-muted)]">
        Tidewell
      </div>
      <div className="ml-3 flex flex-col gap-0.5 border-l border-[var(--sidebar-tree)] pl-2">
        {TIDEWELL_CHANNELS.map((ch) => (
          <button
            key={ch.id}
            type="button"
            onClick={() => onSelectChannel(ch.id)}
            className={`airdust-sidebar-item flex h-[28px] cursor-pointer items-center justify-between rounded-[7px] px-2 text-[13px] text-[var(--sidebar-ink)] ${
              activeSection === "chats" && activeChannelId === ch.id
                ? "airdust-sidebar-active font-semibold"
                : "font-normal"
            }`}
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              <ChannelEmblem channelId={ch.id} size="sm" />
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
      return <Inbox size={15} strokeWidth={1.85} />;
    case "chats":
      return <MessageSquare size={15} strokeWidth={1.85} />;
    case "calendar":
      return <CalendarDays size={15} strokeWidth={1.85} />;
    case "agents":
      return <Sparkles size={15} strokeWidth={1.85} />;
  }
}

function SidebarAccounts({
  activeSection,
  activeAccountFilter,
  workMailCount,
  personalMailCount,
  onSelectAccount,
}: {
  readonly activeSection: NavSection;
  readonly activeAccountFilter: string | null;
  readonly workMailCount: number;
  readonly personalMailCount: number;
  readonly onSelectAccount: (account: string) => void;
}) {
  const accounts = [
    {
      label: "dirk@tidewell.co",
      count: workMailCount > 0 ? workMailCount : undefined,
      icon: <Briefcase size={14} strokeWidth={1.85} className="shrink-0 opacity-70" />,
    },
    {
      label: "dirk@stoffberg.dev",
      count: personalMailCount > 0 ? personalMailCount : undefined,
      icon: <User size={14} strokeWidth={1.85} className="shrink-0 opacity-70" />,
    },
  ];

  return (
    <>
      <div className="mt-6 px-2.5 pb-1.5 text-[11.5px] font-medium text-[var(--sidebar-muted)]">
        Accounts
      </div>
      <div className="flex flex-col gap-0.5">
        {accounts.map((acc) => {
          const isActive = activeSection === "inbox" && activeAccountFilter === acc.label;
          return (
            <button
              key={acc.label}
              type="button"
              onClick={() => onSelectAccount(acc.label)}
              className={`airdust-sidebar-item flex h-[29px] cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13px] text-[var(--sidebar-ink)] ${
                isActive ? "airdust-sidebar-active font-semibold" : "font-normal"
              }`}
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                {acc.icon}
                <span className="truncate">{acc.label}</span>
              </span>
              {acc.count !== undefined && (
                <span className="text-[11.5px] text-[var(--sidebar-muted)] tabular-nums">
                  {acc.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
}

export function SidebarRail({
  activeSection,
  activeAccountFilter,
  counts,
  activeChannelId,
  onSelectSection,
  onSelectAccount,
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
    <aside className="airdust-sidebar flex h-full w-[212px] shrink-0 flex-col px-2.5 pb-3.5 select-none">
      <SidebarTopBar onOpenSettings={onOpenSettings} onToggleCollapse={onToggleCollapse} />

      <nav className="flex flex-col gap-0.5" aria-label="Primary">
        {navItems.map((item) => {
          const isActive =
            activeSection === item.id && !(item.id === "inbox" && activeAccountFilter !== null);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={`airdust-sidebar-item flex h-[30px] cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13.5px] text-[var(--sidebar-ink)] ${
                isActive ? "airdust-sidebar-active font-semibold" : "font-normal"
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <SectionIcon id={item.id} />
                <span>{item.label}</span>
              </span>
              {item.count !== undefined && (
                <span
                  className={`text-[12px] tabular-nums ${
                    item.urgent ? "font-semibold text-ink" : "text-[var(--sidebar-muted)]"
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <SidebarAccounts
        activeSection={activeSection}
        activeAccountFilter={activeAccountFilter}
        workMailCount={counts.workMail}
        personalMailCount={counts.personalMail}
        onSelectAccount={onSelectAccount}
      />

      {activeSection !== "chats" && (
        <SidebarChannels
          activeChannelId={activeChannelId}
          activeSection={activeSection}
          onSelectChannel={onSelectChannel}
        />
      )}
    </aside>
  );
}
