import { type ReactNode, useState } from "react";

import type { SourceProblem } from "../lib/workspaceProblem.ts";
import type {
  AccountSummary,
  MailFolderSelection,
  MailFolderSummary,
  NavSection,
} from "../lib/workspaceTypes.ts";
import { FeedbackButton } from "./feedback/FeedbackButton.tsx";
import { SidebarContextMenu, type SidebarMenuState } from "./SidebarAccountMenu.tsx";
import { SidebarAccountsList } from "./SidebarAccountsList.tsx";
import { SidebarHeaderBar } from "./SidebarHeaderBar.tsx";
import { SidebarUpdateButton } from "./SidebarUpdateButton.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";
import { SectionNavIcon } from "./ui/source-icons.tsx";

interface SidebarCounts {
  readonly inbox: number;
  readonly calendarPending: number;
  readonly notes: number;
  readonly remindersOpen: number;
  readonly snoozed: number;
  readonly settled: number;
  /** What agents ask for, which waits for a yes or no. */
  readonly accessRequests: number;
  readonly mailByAccount: Readonly<Record<string, number>>;
}

interface SidebarRailProps {
  readonly unsentEntry: ReactNode;
  readonly problem: SourceProblem | null;
  readonly networkSign?: ReactNode;
  readonly status?: ReactNode;
  readonly activeSection: NavSection;
  readonly activeAccountFilter: string | null;
  readonly activeMailFolder: MailFolderSelection | null;
  readonly showRemindersSection?: boolean | undefined;
  readonly counts: SidebarCounts;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly mailFolders: ReadonlyArray<MailFolderSummary>;
  readonly onSelectSection: (section: NavSection) => void;
  readonly openAccountIds: ReadonlySet<string>;
  readonly renamingId: string | null;
  readonly onSetRenamingId: (accountId: string | null) => void;
  readonly onToggleAccount: (accountId: string) => void;
  readonly onSelectAccountInbox: (accountId: string) => void;
  readonly onSelectMailFolder: (selection: MailFolderSelection) => void;
  readonly onRenameAccount: (accountId: string, label: string) => void;
  readonly onOpenMailSettings: () => void;
  readonly onOpenSettings: () => void;
  readonly onToggleCollapse: () => void;
}

function NavCount(props: { readonly count: number; readonly needsAnswer: boolean }) {
  const look = props.needsAnswer
    ? "-mr-1.5 min-w-5 rounded-full bg-flag px-1.5 text-center leading-5 font-bold text-black/85"
    : "font-normal text-[var(--sidebar-muted)]";
  return <span className={`airdust-fold-in text-[12px] tabular-nums ${look}`}>{props.count}</span>;
}

function SidebarPrimaryNav(props: {
  readonly activeSection: NavSection;
  readonly hasInboxSubSelection: boolean;
  readonly showRemindersSection: boolean;
  readonly counts: SidebarCounts;
  readonly onSelectSection: (section: NavSection) => void;
  readonly onOpenInboxMenu: (x: number, y: number) => void;
}) {
  const navItems: Array<{
    readonly id: NavSection;
    readonly label: string;
    readonly count?: number | undefined;
  }> = [
    { id: "inbox", label: "Inbox", count: props.counts.inbox > 0 ? props.counts.inbox : undefined },
    {
      id: "calendar",
      label: "Calendar",
      count: props.counts.calendarPending > 0 ? props.counts.calendarPending : undefined,
    },
    { id: "notes", label: "Notes", count: props.counts.notes > 0 ? props.counts.notes : undefined },
  ];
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
    count: props.counts.accessRequests > 0 ? props.counts.accessRequests : undefined,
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
            data-fold={item.id}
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
              <SectionNavIcon id={item.id} isOpen={isActive} />
              <span className="airdust-fold-in">{item.label}</span>
            </span>
            {item.count !== undefined && (
              <NavCount count={item.count} needsAnswer={item.id === "agents"} />
            )}
          </button>
        );
      })}
    </nav>
  );
}

/** The open sidebar: the sections of Airdust and the mail accounts with their mailboxes. */
export function SidebarRail(props: SidebarRailProps) {
  const [renamedId, setRenamedId] = useState<string | null>(null);
  const [menu, setMenu] = useState<SidebarMenuState | null>(null);
  const mailAccounts = props.accounts.filter((a) => a.source === "mail" && a.enabled);
  const currentAccountId = props.activeMailFolder?.accountId ?? props.activeAccountFilter;
  const isAccountShown = props.activeSection === "inbox" && currentAccountId !== null;

  return (
    <aside className="airdust-sidebar flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden px-3 pb-3.5 outline-none select-none">
      <SidebarHeaderBar
        problem={props.problem}
        onOpenSettings={props.onOpenSettings}
        onToggleCollapse={props.onToggleCollapse}
      />
      <div className="airdust-open-width relative isolate min-h-0 flex-1 overflow-y-auto pr-0.5 outline-none">
        <HoverGlide
          rows=".airdust-sidebar-item"
          className="rounded-[7px] bg-[var(--sidebar-hover)]"
        />
        <SidebarPrimaryNav
          activeSection={props.activeSection}
          hasInboxSubSelection={
            props.activeAccountFilter !== null || props.activeMailFolder !== null
          }
          showRemindersSection={props.showRemindersSection ?? false}
          counts={props.counts}
          onSelectSection={props.onSelectSection}
          onOpenInboxMenu={(x, y) => setMenu({ kind: "inbox", x, y })}
        />
        {props.unsentEntry}
        <SidebarAccountsList
          mailAccounts={mailAccounts}
          mailFolders={props.mailFolders}
          mailByAccount={props.counts.mailByAccount}
          current={
            isAccountShown ? { accountId: currentAccountId, folder: props.activeMailFolder } : null
          }
          openIds={props.openAccountIds}
          menuAccountId={menu?.kind === "account" ? menu.account.id : null}
          renamingId={props.renamingId}
          renamedId={renamedId}
          onToggleAccount={props.onToggleAccount}
          onFinishRename={(accountId, isByKeyboard) => {
            setRenamedId(isByKeyboard ? accountId : null);
            props.onSetRenamingId(null);
          }}
          onRenameAccount={props.onRenameAccount}
          onSelectAccountInbox={props.onSelectAccountInbox}
          onSelectMailFolder={props.onSelectMailFolder}
          onOpenAccountMenu={(account, x, y) => setMenu({ kind: "account", account, x, y })}
        />
      </div>
      {props.networkSign !== undefined && (
        <div className="airdust-open-width shrink-0 pt-2 empty:hidden">{props.networkSign}</div>
      )}
      <div className="airdust-open-width shrink-0 pt-2">
        <SidebarUpdateButton isWide />
        <FeedbackButton isWide />
        {props.status}
      </div>
      {menu !== null && (
        <SidebarContextMenu
          menu={menu}
          mailFolders={props.mailFolders}
          snoozedCount={props.counts.snoozed}
          settledCount={props.counts.settled}
          onSelectMailFolder={props.onSelectMailFolder}
          onStartRename={props.onSetRenamingId}
          onOpenMailSettings={props.onOpenMailSettings}
          onClose={() => setMenu(null)}
        />
      )}
    </aside>
  );
}
