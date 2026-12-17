import { useState } from "react";

import type {
  AccountSummary,
  ChatChannel,
  MailFolderSelection,
  MailFolderSummary,
  NavSection,
} from "../lib/workspaceTypes.ts";
import { SidebarContextMenu, type SidebarMenuState } from "./SidebarAccountMenu.tsx";
import { SidebarAccountsList } from "./SidebarAccountsList.tsx";
import { SidebarHeaderBar } from "./SidebarHeaderBar.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { SectionNavIcon } from "./ui/source-icons.tsx";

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
  readonly onSelectAccountInbox: (accountId: string) => void;
  readonly onSelectMailFolder: (selection: MailFolderSelection) => void;
  readonly onRenameAccount: (accountId: string, label: string) => void;
  readonly onOpenMailSettings: () => void;
  readonly onSelectChannel: (channelId: string) => void;
  readonly onOpenSettings: () => void;
  readonly onToggleCollapse: () => void;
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
  readonly onOpenInboxMenu: (x: number, y: number) => void;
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
            onContextMenu={
              item.id === "inbox"
                ? (e) => {
                    e.preventDefault();
                    props.onOpenInboxMenu(e.clientX, e.clientY);
                  }
                : undefined
            }
            className={`airdust-sidebar-item flex h-[31px] cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13.5px] tracking-[-0.01em] ${
              isActive
                ? "airdust-sidebar-active font-semibold text-[var(--sidebar-ink-active)]"
                : "font-medium text-[var(--sidebar-ink)]"
            }`}
          >
            <span className="inline-flex items-center gap-2.5">
              <SectionNavIcon id={item.id} />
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

/** Scrollable left sidebar rail with double-click account rename and right-click mailbox menus. */
export function SidebarRail(props: SidebarRailProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [menu, setMenu] = useState<SidebarMenuState | null>(null);
  const mailAccounts = props.accounts.filter((a) => a.source === "mail" && a.enabled);
  const teamsChannels = props.channels.filter((c) => c.source === "teams");
  const teamsAccount = props.accounts.find((a) => a.source === "teams" && a.enabled);
  const workspaceLabel = teamsAccount?.displayName.replace(/\s+Teams$/i, "").trim() || "Channels";

  return (
    <aside className="airdust-sidebar flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden px-3 pb-3.5 outline-none select-none">
      <SidebarHeaderBar
        onOpenSettings={props.onOpenSettings}
        onToggleCollapse={props.onToggleCollapse}
      />
      <div className="min-h-0 flex-1 overflow-y-auto pr-0.5 outline-none">
        <SidebarPrimaryNav
          activeSection={props.activeSection}
          hasInboxSubSelection={
            props.activeAccountFilter !== null || props.activeMailFolder !== null
          }
          showNotesSection={props.showNotesSection ?? false}
          showRemindersSection={props.showRemindersSection ?? false}
          counts={props.counts}
          onSelectSection={props.onSelectSection}
          onOpenInboxMenu={(x, y) => setMenu({ kind: "inbox", x, y })}
        />
        <SidebarAccountsList
          activeSection={props.activeSection}
          activeAccountFilter={props.activeAccountFilter}
          mailAccounts={mailAccounts}
          mailByAccount={props.counts.mailByAccount}
          renamingId={renamingId}
          onSetRenamingId={setRenamingId}
          onSelectAccount={props.onSelectAccount}
          onRenameAccount={props.onRenameAccount}
          onOpenAccountMenu={(account, x, y) => setMenu({ kind: "account", account, x, y })}
        />
        {props.activeSection === "inbox" && teamsChannels.length > 0 && (
          <SidebarChannelsTree
            workspaceLabel={workspaceLabel}
            channels={teamsChannels}
            activeSection={props.activeSection}
            activeChannelId={props.activeChannelId}
            onSelectChannel={props.onSelectChannel}
          />
        )}
      </div>
      {menu !== null && (
        <SidebarContextMenu
          menu={menu}
          mailFolders={props.mailFolders}
          snoozedCount={props.counts.snoozed}
          settledCount={props.counts.settled}
          onSelectAccountInbox={props.onSelectAccountInbox}
          onSelectMailFolder={props.onSelectMailFolder}
          onStartRename={setRenamingId}
          onOpenMailSettings={props.onOpenMailSettings}
          onClose={() => setMenu(null)}
        />
      )}
    </aside>
  );
}
