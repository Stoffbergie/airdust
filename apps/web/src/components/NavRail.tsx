import { ArrowUpCircleIcon, CheckIcon, ChevronRightIcon, ChevronsUpDownIcon } from "lucide-react";
import { useRef, useState } from "react";

import type {
  Account,
  Availability,
  DesktopUpdateState,
  ScopeCounts,
  SettableAvailability,
  Team,
} from "@teamdust/contracts";

import { presenceDotClass, presenceLabel, SETTABLE_AVAILABILITY } from "../lib/presence.ts";
import { useDismiss } from "../lib/useDismiss.ts";
import { useTopLayer } from "../lib/useTopLayer.ts";
import { IconButton } from "./ui/icon-button.tsx";
import { SidebarToggleGlyph, SMALL_ICON } from "./ui/icons.tsx";

export type Place = "chats" | "unread" | "activity" | "saved" | "snoozed" | "calendar" | "channel";

interface NavRailProps {
  readonly place: Place;
  readonly activeChannelId: string | null;
  readonly counts: ScopeCounts | null;
  readonly teams: ReadonlyArray<Team>;
  readonly accounts: ReadonlyArray<Account>;
  readonly selfAvailability: Availability;
  readonly appUpdate: DesktopUpdateState | null;
  readonly onInstallUpdate: () => void;
  readonly onToggleSidebar: () => void;
  readonly onSelectPlace: (place: Exclude<Place, "channel">) => void;
  readonly onSelectChannel: (channelId: string) => void;
  readonly onSwitchAccount: (tenantId: string) => void;
  readonly onSetAvailability: (availability: SettableAvailability) => void;
}

const ROW =
  "focus-inset flex w-full shrink-0 items-center gap-2 rounded-row text-left text-ui transition-colors duration-120 ease-(--ease-out-quick)";
const ROW_ACTIVE = "bg-soft font-medium text-fg";
const ROW_IDLE = "text-icon hover:bg-faint hover:text-fg";

function accountLabel(account: Account): string {
  return account.tenantName ?? account.displayName;
}

function WorkspaceSwitcher({
  accounts,
  selfAvailability,
  onSwitchAccount,
  onSetAvailability,
}: Pick<NavRailProps, "accounts" | "selfAvailability" | "onSwitchAccount" | "onSetAvailability">) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  useDismiss(containerRef, open, close);
  useTopLayer(menuRef, open);

  const activeAccount = accounts.find((account) => account.active) ?? accounts[0];
  if (activeAccount === undefined) return null;

  const statusDot =
    selfAvailability === "Available" ? null : (presenceDotClass(selfAvailability) ?? "bg-muted");

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        data-workspace-trigger
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${accountLabel(activeAccount)}, ${presenceLabel(selfAvailability)}. Switch account or status`}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
        className={`${ROW} h-place px-2.5 font-semibold text-fg [anchor-name:--workspace-menu] ${open ? "bg-soft" : "hover:bg-faint"}`}
      >
        <span className="min-w-0 truncate">{accountLabel(activeAccount)}</span>
        {statusDot !== null ? (
          <span
            title={presenceLabel(selfAvailability)}
            className={`size-2 shrink-0 rounded-full ${statusDot}`}
          />
        ) : null}
        <span className="flex-1" />
        <ChevronsUpDownIcon {...SMALL_ICON} className="shrink-0 text-muted" aria-hidden="true" />
      </button>

      {open ? (
        <div
          ref={menuRef}
          popover="manual"
          role="menu"
          aria-label="Account and status"
          className="fixed inset-auto top-[anchor(bottom)] left-[anchor(left)] m-0 mt-1 w-60 origin-top-left animate-popover-in rounded-popover border border-popover-border bg-popover p-1 text-fg shadow-popover [position-anchor:--workspace-menu]"
        >
          <div className="px-2.5 pt-1.5 pb-1 text-meta text-muted">Accounts</div>
          {accounts.map((account) => (
            <button
              key={account.tenantId}
              type="button"
              role="menuitemradio"
              aria-checked={account.active}
              onClick={() => {
                close();
                if (!account.active) onSwitchAccount(account.tenantId);
              }}
              className="flex w-full items-center gap-2 rounded-clip px-2.5 py-1.5 text-left focus-inset hover:bg-popover-chosen"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ui text-fg">{accountLabel(account)}</span>
                <span className="block truncate text-meta text-secondary">{account.upn}</span>
              </span>
              {account.active ? (
                <CheckIcon {...SMALL_ICON} className="shrink-0 text-fg" aria-hidden="true" />
              ) : null}
            </button>
          ))}

          <div className="mx-2.5 my-1 border-t border-hairline-strong" />

          <div className="px-2.5 pt-1.5 pb-1 text-meta text-muted">Status</div>
          {SETTABLE_AVAILABILITY.map((option) => {
            const current = option.value === selfAvailability;
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={current}
                onClick={() => {
                  close();
                  if (!current) onSetAvailability(option.value);
                }}
                className="flex h-8 w-full items-center gap-2.5 rounded-clip px-2.5 text-left text-ui text-fg focus-inset hover:bg-popover-chosen"
              >
                <span
                  aria-hidden="true"
                  className={`size-2 shrink-0 rounded-full ${presenceDotClass(option.value) ?? "bg-muted"}`}
                />
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {current ? (
                  <CheckIcon {...SMALL_ICON} className="shrink-0 text-fg" aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function NavRail({
  place,
  activeChannelId,
  counts,
  teams,
  accounts,
  selfAvailability,
  appUpdate,
  onInstallUpdate,
  onToggleSidebar,
  onSelectPlace,
  onSelectChannel,
  onSwitchAccount,
  onSetAvailability,
}: NavRailProps) {
  const [collapsedTeams, setCollapsedTeams] = useState<ReadonlySet<string>>(new Set());

  const isDesktop = typeof window !== "undefined" && window.teamdustDesktop !== undefined;

  const toggleTeam = (teamId: string) => {
    setCollapsedTeams((prev) => {
      const next = new Set(prev);
      if (next.has(teamId)) next.delete(teamId);
      else next.add(teamId);
      return next;
    });
  };

  const places: ReadonlyArray<{
    readonly id: Exclude<Place, "channel">;
    readonly label: string;
    readonly count: number;
    readonly countNeedsYou: boolean;
  }> = [
    { id: "chats", label: "Chats", count: counts?.unreadChats ?? 0, countNeedsYou: true },
    {
      id: "unread",
      label: "Unread",
      count: (counts?.unreadChats ?? 0) + (counts?.unreadChannels ?? 0),
      countNeedsYou: true,
    },
    { id: "activity", label: "Activity", count: counts?.unreadActivity ?? 0, countNeedsYou: true },
    {
      id: "saved",
      label: "Saved",
      count: (counts?.savedCount ?? 0) + (counts?.bookmarkedCount ?? 0),
      countNeedsYou: false,
    },
    { id: "snoozed", label: "Snoozed", count: counts?.snoozedCount ?? 0, countNeedsYou: false },
    {
      id: "calendar",
      label: "Calendar",
      count: counts?.upcomingMeetingsToday ?? 0,
      countNeedsYou: false,
    },
  ];

  return (
    <aside
      aria-label="Sidebar"
      className="flex h-full w-sidebar shrink-0 flex-col border-r border-hairline px-3 pb-3"
    >
      <div className="flex h-topline shrink-0 items-center pt-topline-pad app-drag">
        {isDesktop ? <span className="h-3 w-window-buttons shrink-0" aria-hidden="true" /> : null}
        <span className="flex-1" />
        <IconButton label="Hide sidebar" onClick={onToggleSidebar} className="-mr-1">
          <SidebarToggleGlyph />
        </IconButton>
      </div>

      <WorkspaceSwitcher
        accounts={accounts}
        selfAvailability={selfAvailability}
        onSwitchAccount={onSwitchAccount}
        onSetAvailability={onSetAvailability}
      />

      <nav aria-label="Places" className="flex shrink-0 flex-col gap-px pt-3">
        {places.map((item) => {
          const active = place === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => onSelectPlace(item.id)}
              className={`${ROW} h-place px-2.5 ${active ? ROW_ACTIVE : ROW_IDLE}`}
            >
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.count > 0 ? (
                <span
                  className={`shrink-0 text-label font-normal tabular ${
                    item.countNeedsYou ? "text-fg" : "text-muted"
                  }`}
                >
                  {item.count.toLocaleString()}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      {teams.length > 0 ? (
        <nav
          aria-label="Teams"
          className="mt-6 no-scrollbar flex min-h-0 flex-1 flex-col gap-px overflow-y-auto overscroll-contain"
        >
          <h2 className="shrink-0 px-2.5 pb-1.5 text-label font-normal text-muted">Teams</h2>
          {teams.map((team) => {
            const collapsed = collapsedTeams.has(team.id);
            const hiddenUnread = collapsed
              ? team.channels.reduce((sum, channel) => sum + channel.unreadCount, 0)
              : 0;
            return (
              <div key={team.id} className="shrink-0 pb-1.5">
                <button
                  type="button"
                  aria-expanded={!collapsed}
                  onClick={() => toggleTeam(team.id)}
                  className={`${ROW} h-place px-2.5 text-fg-read hover:bg-faint hover:text-fg`}
                >
                  <span className="min-w-0 flex-1 truncate">{team.name}</span>
                  {hiddenUnread > 0 ? (
                    <span className="shrink-0 text-label text-fg tabular">{hiddenUnread}</span>
                  ) : null}
                  <ChevronRightIcon
                    {...SMALL_ICON}
                    aria-hidden="true"
                    className={`shrink-0 text-muted transition-transform duration-120 ease-(--ease-out-quick) ${
                      collapsed ? "" : "rotate-90"
                    }`}
                  />
                </button>
                {collapsed ? null : (
                  <div className="mt-px ml-2.5 flex flex-col gap-px border-l border-hairline-strong pl-1.5">
                    {team.channels.map((channel) => {
                      const active = place === "channel" && activeChannelId === channel.id;
                      const unread = channel.unreadCount > 0;
                      let tone = ROW_IDLE;
                      if (active) tone = ROW_ACTIVE;
                      else if (unread) tone = "font-medium text-fg hover:bg-faint";
                      return (
                        <button
                          key={channel.id}
                          type="button"
                          data-channel
                          aria-current={active ? "page" : undefined}
                          onClick={() => onSelectChannel(channel.id)}
                          className={`${ROW} h-place px-2.5 ${tone}`}
                        >
                          <span className="min-w-0 flex-1 truncate">{channel.name}</span>
                          {unread ? (
                            <span className="shrink-0 text-label font-normal text-fg tabular">
                              {channel.unreadCount}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      ) : null}

      {appUpdate?.status === "downloaded" ? (
        <div className="shrink-0 pt-2">
          <button
            type="button"
            onClick={onInstallUpdate}
            title={
              appUpdate.downloadedVersion
                ? `Restart Teamdust to install v${appUpdate.downloadedVersion}`
                : "Restart Teamdust to install the downloaded update"
            }
            className={`${ROW} h-place bg-soft px-2.5 font-medium text-fg hover:bg-faint`}
            data-update-ready=""
          >
            <ArrowUpCircleIcon
              size={15}
              strokeWidth={2.2}
              className="shrink-0 text-fg"
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 truncate">Restart to update</span>
          </button>
        </div>
      ) : null}
    </aside>
  );
}
