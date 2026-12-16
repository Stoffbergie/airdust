import {
  Briefcase,
  Calendar,
  Inbox,
  MessageSquare,
  PanelLeft,
  Settings,
  Sun,
  User,
} from "lucide-react";

import { isDesktopHost } from "../lib/desktopHost.ts";
import type { AccountSummary, ChatChannel, NavSection } from "../lib/workspaceTypes.ts";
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
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly activeChannelId: string;
  readonly onSelectSection: (section: NavSection) => void;
  readonly onSelectAccount: (account: string) => void;
  readonly onSelectChannel: (channelId: string) => void;
  readonly onOpenSettings: () => void;
  readonly onToggleCollapse: () => void;
}

function SectionIcon({ id }: { readonly id: NavSection }) {
  switch (id) {
    case "inbox":
      return <Inbox size={15.5} strokeWidth={2} />;
    case "chats":
      return <MessageSquare size={15.5} strokeWidth={2} />;
    case "calendar":
      return <Calendar size={15.5} strokeWidth={2} />;
    case "agents":
      return <Sun size={15.5} strokeWidth={2} />;
  }
}

function SidebarTrafficHeader(props: {
  readonly onOpenSettings: () => void;
  readonly onToggleCollapse: () => void;
}) {
  const nativeTrafficLights = isDesktopHost();
  return (
    <div className="airdust-drag-region flex h-[54px] shrink-0 items-center justify-between px-1.5">
      {nativeTrafficLights ? (
        <span className="inline-block w-[56px]" aria-hidden="true" />
      ) : (
        <span className="inline-flex items-center gap-2" aria-hidden="true">
          <span className="h-3 w-3 rounded-full bg-[var(--tl-red)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
          <span className="h-3 w-3 rounded-full bg-[var(--tl-yellow)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
          <span className="h-3 w-3 rounded-full bg-[var(--tl-green)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
        </span>
      )}
      <span className="airdust-no-drag inline-flex items-center gap-0.5">
        <IconTooltip label="Settings">
          <button
            type="button"
            onClick={props.onOpenSettings}
            aria-label="Settings"
            className="airdust-press airdust-sidebar-item inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)] hover:text-ink"
          >
            <Settings size={15} strokeWidth={1.85} />
          </button>
        </IconTooltip>
        <IconTooltip label="Collapse sidebar">
          <button
            type="button"
            onClick={props.onToggleCollapse}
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

function SidebarAccountsList(props: {
  readonly activeSection: NavSection;
  readonly activeAccountFilter: string | null;
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly workMail: number;
  readonly personalMail: number;
  readonly onSelectAccount: (account: string) => void;
}) {
  if (props.mailAccounts.length === 0) {
    return null;
  }
  return (
    <>
      <div className="mt-6 px-2.5 pb-1.5 text-[11.5px] font-medium text-[var(--sidebar-muted)]">
        Accounts
      </div>
      <div className="flex flex-col gap-0.5">
        {props.mailAccounts.map((acc) => {
          const isActive =
            props.activeSection === "inbox" && props.activeAccountFilter === acc.address;
          const cnt = acc.isPersonal ? props.personalMail : props.workMail;
          return (
            <button
              key={acc.id}
              type="button"
              onClick={() => props.onSelectAccount(acc.address)}
              className={`airdust-sidebar-item flex h-[29px] cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13px] tracking-[-0.01em] ${
                isActive
                  ? "airdust-sidebar-active font-semibold text-[var(--sidebar-ink-active)]"
                  : "font-medium text-[var(--sidebar-ink)]"
              }`}
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                {acc.isPersonal ? (
                  <User size={14} strokeWidth={1.9} className="shrink-0 opacity-75" />
                ) : (
                  <Briefcase size={14} strokeWidth={1.9} className="shrink-0 opacity-75" />
                )}
                <span className="truncate">{acc.address}</span>
              </span>
              {cnt > 0 && (
                <span className="text-[11.5px] text-[var(--sidebar-muted)] tabular-nums">
                  {cnt}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
}

function SidebarChannelsTree(props: {
  readonly workspaceLabel: string;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly activeSection: NavSection;
  readonly activeChannelId: string;
  readonly onSelectChannel: (channelId: string) => void;
}) {
  return (
    <>
      <div className="mt-6 px-2.5 pb-1.5 text-[11.5px] font-medium text-[var(--sidebar-muted)]">
        {props.workspaceLabel}
      </div>
      <div className="ml-3 flex flex-col gap-0.5 border-l border-[var(--sidebar-tree)] pl-2">
        {props.channels.map((ch) => {
          const isActive = props.activeSection === "chats" && props.activeChannelId === ch.id;
          return (
            <button
              key={ch.id}
              type="button"
              onClick={() => props.onSelectChannel(ch.id)}
              className={`airdust-sidebar-item flex h-[28px] cursor-pointer items-center justify-between rounded-[7px] px-2 text-[13px] tracking-[-0.01em] ${
                isActive
                  ? "airdust-sidebar-active font-semibold text-[var(--sidebar-ink-active)]"
                  : "font-medium text-[var(--sidebar-ink)]"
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
          );
        })}
      </div>
    </>
  );
}

/** Primary left sidebar rail populated exclusively from live `airdustd` accounts and channels. */
export function SidebarRail({
  activeSection,
  activeAccountFilter,
  counts,
  accounts,
  channels,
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
  const mailAccounts = accounts.filter((a) => a.source === "mail" && a.enabled);
  const teamsChannels = channels.filter((c) => c.source === "teams");
  const teamsAccount = accounts.find((a) => a.source === "teams" && a.enabled);
  const workspaceLabel = teamsAccount?.displayName.replace(/\s+Teams$/i, "").trim() || "Channels";

  return (
    <aside className="airdust-sidebar flex h-full w-full min-w-0 flex-col px-3 pb-3.5 select-none">
      <SidebarTrafficHeader onOpenSettings={onOpenSettings} onToggleCollapse={onToggleCollapse} />
      <nav className="flex flex-col gap-0.5" aria-label="Primary">
        {navItems.map((item) => {
          const isActive =
            activeSection === item.id && !(item.id === "inbox" && activeAccountFilter !== null);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={`airdust-sidebar-item flex h-[31px] cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13.5px] tracking-[-0.01em] ${
                isActive
                  ? "airdust-sidebar-active font-semibold text-[var(--sidebar-ink-active)]"
                  : "font-medium text-[var(--sidebar-ink)]"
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
      <SidebarAccountsList
        activeSection={activeSection}
        activeAccountFilter={activeAccountFilter}
        mailAccounts={mailAccounts}
        workMail={counts.workMail}
        personalMail={counts.personalMail}
        onSelectAccount={onSelectAccount}
      />
      {activeSection === "inbox" && teamsChannels.length > 0 && (
        <SidebarChannelsTree
          workspaceLabel={workspaceLabel}
          channels={teamsChannels}
          activeSection={activeSection}
          activeChannelId={activeChannelId}
          onSelectChannel={onSelectChannel}
        />
      )}
    </aside>
  );
}
