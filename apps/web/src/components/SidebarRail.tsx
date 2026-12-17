import {
  Briefcase,
  Calendar,
  CheckSquare,
  FileText,
  Inbox,
  MessageSquare,
  Sun,
  User,
} from "lucide-react";

import type {
  AccountSummary,
  ChatChannel,
  MailFolderSelection,
  MailFolderSummary,
  NavSection,
} from "../lib/workspaceTypes.ts";
import { SidebarHeaderBar } from "./SidebarHeaderBar.tsx";
import { SidebarMailboxesSection } from "./SidebarMailboxesSection.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";

interface SidebarCounts {
  readonly inbox: number;
  readonly chats: number;
  readonly calendarPending: number;
  readonly notes: number;
  readonly remindersOpen: number;
  readonly agentsPending: number;
  readonly snoozed: number;
  readonly settled: number;
  readonly mailByAccount: Readonly<Record<string, number>>;
}

interface SidebarRailProps {
  readonly activeSection: NavSection;
  readonly activeAccountFilter: string | null;
  readonly activeMailFolder: MailFolderSelection | null;
  readonly showNotesSection?: boolean | undefined;
  readonly showRemindersSection?: boolean | undefined;
  readonly counts: SidebarCounts;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly mailFolders: ReadonlyArray<MailFolderSummary>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly activeChannelId: string;
  readonly onSelectSection: (section: NavSection) => void;
  readonly onSelectAccount: (accountId: string) => void;
  readonly onSelectMailFolder: (selection: MailFolderSelection) => void;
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
    case "notes":
      return <FileText size={15.5} strokeWidth={2} />;
    case "reminders":
      return <CheckSquare size={15.5} strokeWidth={2} />;
    case "agents":
      return <Sun size={15.5} strokeWidth={2} />;
  }
}

function SidebarAccountsList(props: {
  readonly activeSection: NavSection;
  readonly activeAccountFilter: string | null;
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly mailByAccount: Readonly<Record<string, number>>;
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
          const isActive = props.activeSection === "inbox" && props.activeAccountFilter === acc.id;
          const cnt = props.mailByAccount[acc.id] ?? 0;
          const displayLabel = acc.label && acc.label !== acc.address ? acc.label : acc.address;
          return (
            <button
              key={acc.id}
              type="button"
              onClick={() => props.onSelectAccount(acc.id)}
              title={acc.address}
              className={`airdust-sidebar-item flex h-[29px] cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2.5 text-[13px] tracking-[-0.01em] ${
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
                <span className="truncate">{displayLabel}</span>
              </span>
              {cnt > 0 && (
                <span className="shrink-0 text-[11.5px] text-[var(--sidebar-muted)] tabular-nums">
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

function SidebarPrimaryNav(props: {
  readonly activeSection: NavSection;
  readonly hasInboxSubSelection: boolean;
  readonly showNotesSection: boolean;
  readonly showRemindersSection: boolean;
  readonly counts: SidebarCounts;
  readonly onSelectSection: (section: NavSection) => void;
}) {
  const navItems: Array<{
    readonly id: NavSection;
    readonly label: string;
    readonly count?: number | undefined;
    readonly urgent?: boolean | undefined;
  }> = [
    { id: "inbox", label: "Inbox", count: props.counts.inbox > 0 ? props.counts.inbox : undefined },
    { id: "chats", label: "Chats", count: props.counts.chats > 0 ? props.counts.chats : undefined },
    {
      id: "calendar",
      label: "Calendar",
      count: props.counts.calendarPending > 0 ? props.counts.calendarPending : undefined,
      urgent: props.counts.calendarPending > 0,
    },
  ];
  if (props.showNotesSection) {
    navItems.push({
      id: "notes",
      label: "Notes",
      count: props.counts.notes > 0 ? props.counts.notes : undefined,
    });
  }
  if (props.showRemindersSection) {
    navItems.push({
      id: "reminders",
      label: "Reminders",
      count: props.counts.remindersOpen > 0 ? props.counts.remindersOpen : undefined,
    });
  }
  navItems.push({
    id: "agents",
    label: "Agents",
    count: props.counts.agentsPending > 0 ? props.counts.agentsPending : undefined,
    urgent: props.counts.agentsPending > 0,
  });
  return (
    <nav className="flex flex-col gap-0.5" aria-label="Primary">
      {navItems.map((item) => {
        const isActive =
          props.activeSection === item.id && !(item.id === "inbox" && props.hasInboxSubSelection);
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => props.onSelectSection(item.id)}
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
  );
}

/** Primary left sidebar rail populated exclusively from live `airdustd` accounts and channels. */
export function SidebarRail({
  activeSection,
  activeAccountFilter,
  activeMailFolder,
  showNotesSection = false,
  showRemindersSection = false,
  counts,
  accounts,
  mailFolders,
  channels,
  activeChannelId,
  onSelectSection,
  onSelectAccount,
  onSelectMailFolder,
  onSelectChannel,
  onOpenSettings,
  onToggleCollapse,
}: SidebarRailProps) {
  const mailAccounts = accounts.filter((a) => a.source === "mail" && a.enabled);
  const teamsChannels = channels.filter((c) => c.source === "teams");
  const teamsAccount = accounts.find((a) => a.source === "teams" && a.enabled);
  const workspaceLabel = teamsAccount?.displayName.replace(/\s+Teams$/i, "").trim() || "Channels";

  return (
    <aside className="airdust-sidebar flex h-full w-full min-w-0 flex-col px-3 pb-3.5 outline-none select-none">
      <SidebarHeaderBar onOpenSettings={onOpenSettings} onToggleCollapse={onToggleCollapse} />
      <div className="flex-1 overflow-y-auto pr-0.5 outline-none">
        <SidebarPrimaryNav
          activeSection={activeSection}
          hasInboxSubSelection={activeAccountFilter !== null || activeMailFolder !== null}
          showNotesSection={showNotesSection}
          showRemindersSection={showRemindersSection}
          counts={counts}
          onSelectSection={onSelectSection}
        />
        <SidebarAccountsList
          activeSection={activeSection}
          activeAccountFilter={activeAccountFilter}
          mailAccounts={mailAccounts}
          mailByAccount={counts.mailByAccount}
          onSelectAccount={onSelectAccount}
        />
        <SidebarMailboxesSection
          activeMailFolder={activeSection === "inbox" ? activeMailFolder : null}
          mailFolders={mailFolders}
          mailAccounts={mailAccounts}
          snoozedCount={counts.snoozed}
          settledCount={counts.settled}
          onSelectFolder={onSelectMailFolder}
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
      </div>
    </aside>
  );
}
