import { PanelLeft } from "lucide-react";
import { type ReactNode, useState } from "react";

import { isDesktopHost } from "../lib/desktopHost.ts";
import type { SourceProblem } from "../lib/workspaceProblem.ts";
import type {
  AccountSummary,
  MailFolderSelection,
  MailFolderSummary,
  NavSection,
} from "../lib/workspaceTypes.ts";
import { FeedbackButton } from "./feedback/FeedbackButton.tsx";
import { SidebarContextMenu, type SidebarMenuState } from "./SidebarAccountMenu.tsx";
import { SidebarSettingsButton } from "./SidebarSettingsButton.tsx";
import { SidebarUpdateButton } from "./SidebarUpdateButton.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { AccountGlyph, SectionNavIcon } from "./ui/source-icons.tsx";

interface SectionButton {
  readonly id: NavSection;
  readonly label: string;
  /** Whether something in it waits for a yes or no. */
  readonly needsAnswer?: boolean;
}

function listSections(
  hasReminders: boolean,
  hasAccessRequests: boolean,
): ReadonlyArray<SectionButton> {
  return [
    { id: "inbox", label: "Inbox" },
    { id: "calendar", label: "Calendar" },
    { id: "notes", label: "Notes" },
    ...(hasReminders ? [{ id: "reminders" as const, label: "Reminders" }] : []),
    hasAccessRequests
      ? { id: "agents", label: "Agents, waiting for you", needsAnswer: true }
      : { id: "agents", label: "Agents" },
  ];
}

function ShortLine() {
  return (
    <div
      className="airdust-fold-in my-1.5 h-px w-5 shrink-0 bg-[var(--sidebar-line,var(--hairline))]"
      aria-hidden="true"
    />
  );
}

/** The room for the macOS window buttons, one bar with the header of the list beside it. */
function WindowButtonsBar() {
  return (
    <div
      className="h-[54px] w-full shrink-0 border-b border-hairline bg-[var(--sheet-list)]"
      aria-hidden="true"
    />
  );
}

/** Stands above the rows that scroll, so it is always in reach. */
function ExpandButton({ onExpand }: { readonly onExpand: () => void }) {
  return (
    <div className="airdust-no-drag airdust-folded-width flex shrink-0 flex-col items-center gap-1.5 pt-3 pb-1.5">
      <IconTooltip label="Expand sidebar" side="right">
        <button
          type="button"
          data-fold="toggle"
          onClick={onExpand}
          aria-label="Expand sidebar"
          className="airdust-sidebar-item inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)] hover:text-[var(--sidebar-ink-active)]"
        >
          <PanelLeft size={15} strokeWidth={1.9} />
        </button>
      </IconTooltip>
      <ShortLine />
    </div>
  );
}

function CollapsedAccountsList(props: {
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly activeSection: NavSection;
  readonly currentAccountId: string | null;
  readonly mailByAccount: Readonly<Record<string, number>>;
  readonly onSelectAccount: (accountId: string) => void;
  readonly onOpenAccountMenu: (account: AccountSummary, x: number, y: number) => void;
}) {
  if (props.mailAccounts.length === 0) return null;
  return (
    <>
      <ShortLine />
      <div className="flex flex-col items-center gap-[3px]" aria-label="Accounts">
        {props.mailAccounts.map((acc) => {
          const isActive = props.activeSection === "inbox" && props.currentAccountId === acc.id;
          const displayLabel = acc.label && acc.label !== acc.address ? acc.label : acc.address;
          const count = props.mailByAccount[acc.id] ?? 0;
          const tooltip = count > 0 ? `${displayLabel} (${String(count)})` : displayLabel;
          return (
            <IconTooltip key={acc.id} label={tooltip} side="right">
              <button
                type="button"
                data-fold={acc.id}
                onClick={() => props.onSelectAccount(acc.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  props.onOpenAccountMenu(acc, e.clientX, e.clientY);
                }}
                aria-label={displayLabel}
                className={`airdust-sidebar-item relative inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] ${
                  isActive
                    ? "airdust-sidebar-active text-[var(--sidebar-ink-active)]"
                    : "text-[var(--sidebar-ink)]"
                }`}
              >
                <AccountGlyph
                  icon={acc.icon}
                  provider={acc.mailProvider}
                  size={14.5}
                  className="shrink-0"
                />
                {count > 0 && (
                  <span
                    className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-accent"
                    aria-hidden="true"
                  />
                )}
              </button>
            </IconTooltip>
          );
        })}
      </div>
    </>
  );
}

function CollapsedNavButtons(props: {
  readonly items: ReadonlyArray<SectionButton>;
  readonly activeSection: NavSection;
  readonly hasInboxSubSelection: boolean;
  readonly onSelectSection: (section: NavSection) => void;
  readonly onOpenInboxMenu: (x: number, y: number) => void;
}) {
  return (
    <nav className="flex shrink-0 flex-col items-center gap-[3px]" aria-label="Primary">
      {props.items.map((item) => {
        const isActive =
          props.activeSection === item.id && !(item.id === "inbox" && props.hasInboxSubSelection);
        return (
          <IconTooltip key={item.id} label={item.label} side="right">
            <button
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
              aria-label={item.label}
              className={`airdust-sidebar-item relative inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] ${
                isActive
                  ? "airdust-sidebar-active text-[var(--sidebar-ink-active)]"
                  : "text-[var(--sidebar-ink)]"
              }`}
            >
              <SectionNavIcon id={item.id} size={15.5} strokeWidth={2} />
              {item.needsAnswer === true && (
                <span
                  className="absolute top-1 right-1 h-2 w-2 rounded-full bg-flag ring-1 ring-[var(--sidebar-ink-active)]"
                  aria-hidden="true"
                />
              )}
            </button>
          </IconTooltip>
        );
      })}
    </nav>
  );
}

/** Narrow icon-only sidebar rail rendered when the full sidebar is collapsed. */
export function CollapsedSidebarRail(props: {
  readonly unsentEntry: ReactNode;
  readonly problem: SourceProblem | null;
  readonly networkSign?: ReactNode;
  readonly status?: ReactNode;
  readonly activeSection: NavSection;
  readonly activeAccountFilter: string | null;
  readonly activeMailFolder: MailFolderSelection | null;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly mailFolders: ReadonlyArray<MailFolderSummary>;
  readonly mailByAccount: Readonly<Record<string, number>>;
  readonly snoozedCount: number;
  readonly settledCount: number;
  readonly hasAccessRequests: boolean;
  readonly showRemindersSection?: boolean | undefined;
  readonly onExpand: () => void;
  readonly onSelectSection: (section: NavSection) => void;
  readonly onSelectAccount: (accountId: string) => void;
  readonly onSelectAccountInbox: (accountId: string) => void;
  readonly onSelectMailFolder: (selection: MailFolderSelection) => void;
  readonly onStartRename: (accountId: string) => void;
  readonly onOpenMailSettings: () => void;
  readonly onOpenSettings: () => void;
}) {
  const [menu, setMenu] = useState<SidebarMenuState | null>(null);
  const mailAccounts = props.accounts.filter((a) => a.source === "mail" && a.enabled);

  return (
    <div className="airdust-sidebar airdust-drag-region flex h-full min-h-0 flex-col items-start justify-between overflow-hidden pb-3">
      {isDesktopHost() && <WindowButtonsBar />}
      <ExpandButton onExpand={props.onExpand} />
      <div className="airdust-no-drag airdust-folded-width airdust-folded-rows relative isolate flex min-h-0 flex-1 flex-col items-center gap-1.5 overflow-y-auto">
        <HoverGlide
          rows=".airdust-sidebar-item"
          className="rounded-[7px] bg-[var(--sidebar-hover)]"
        />
        <CollapsedNavButtons
          items={listSections(props.showRemindersSection === true, props.hasAccessRequests)}
          activeSection={props.activeSection}
          hasInboxSubSelection={
            props.activeAccountFilter !== null || props.activeMailFolder !== null
          }
          onSelectSection={props.onSelectSection}
          onOpenInboxMenu={(x, y) => setMenu({ kind: "inbox", x, y })}
        />
        {props.unsentEntry}
        <CollapsedAccountsList
          mailAccounts={mailAccounts}
          activeSection={props.activeSection}
          currentAccountId={props.activeMailFolder?.accountId ?? props.activeAccountFilter}
          mailByAccount={props.mailByAccount}
          onSelectAccount={props.onSelectAccount}
          onOpenAccountMenu={(account, x, y) => setMenu({ kind: "account", account, x, y })}
        />
      </div>
      <div className="airdust-no-drag airdust-folded-width flex shrink-0 flex-col items-center gap-1 pt-2">
        {props.networkSign}
        {props.status}
        <SidebarUpdateButton />
        <FeedbackButton />
        <SidebarSettingsButton
          problem={props.problem}
          sizeClass="h-8 w-8"
          tooltipSide="right"
          onOpenSettings={props.onOpenSettings}
        />
      </div>
      {menu !== null && (
        <SidebarContextMenu
          menu={menu}
          mailFolders={props.mailFolders}
          mailByAccount={props.mailByAccount}
          snoozedCount={props.snoozedCount}
          settledCount={props.settledCount}
          showAccountFolders
          onSelectAccountInbox={props.onSelectAccountInbox}
          onSelectMailFolder={props.onSelectMailFolder}
          onStartRename={props.onStartRename}
          onOpenMailSettings={props.onOpenMailSettings}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
