import type {
  Account,
  Availability,
  DesktopUpdateState,
  ScopeCounts,
  SettableAvailability,
  Team,
} from "@teamdust/contracts";
import { ArrowUpCircle, ChevronDown, ChevronRight, ChevronsUpDown, Hash } from "lucide-react";
import { useState } from "react";

import { SenderAvatar } from "./SenderAvatar.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { SidebarToggleGlyph } from "./ui/icons.tsx";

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

const AVAILABILITY_OPTIONS: ReadonlyArray<{
  readonly value: SettableAvailability;
  readonly label: string;
  readonly dot: string;
}> = [
  { value: "Available", label: "Available", dot: "bg-presence-available" },
  { value: "Busy", label: "Busy", dot: "bg-presence-busy" },
  { value: "DoNotDisturb", label: "Do not disturb", dot: "bg-presence-busy" },
  { value: "BeRightBack", label: "Be right back", dot: "bg-presence-away" },
  { value: "Away", label: "Away", dot: "bg-presence-away" },
];

function labelForAvailability(availability: Availability): string {
  if (availability === "DoNotDisturb") return "Do not disturb";
  if (availability === "BeRightBack") return "Be right back";
  if (availability === "PresenceUnknown") return "Offline";
  return availability;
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
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);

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
    readonly countIsUnread: boolean;
  }> = [
    {
      id: "chats",
      label: "Chats",
      count: counts?.unreadChats ?? 0,
      countIsUnread: true,
    },
    {
      id: "unread",
      label: "Unread",
      count: (counts?.unreadChats ?? 0) + (counts?.unreadChannels ?? 0),
      countIsUnread: true,
    },
    {
      id: "activity",
      label: "Activity",
      count: counts?.unreadActivity ?? 0,
      countIsUnread: true,
    },
    {
      id: "saved",
      label: "Saved",
      count: (counts?.savedCount ?? 0) + (counts?.bookmarkedCount ?? 0),
      countIsUnread: false,
    },
    {
      id: "snoozed",
      label: "Snoozed",
      count: counts?.snoozedCount ?? 0,
      countIsUnread: false,
    },
    {
      id: "calendar",
      label: "Calendar",
      count: counts?.upcomingMeetingsToday ?? 0,
      countIsUnread: false,
    },
  ];

  const activeAccount = accounts.find((acc) => acc.active) ?? accounts[0] ?? null;

  return (
    <aside
      aria-label="Sidebar"
      className="flex h-full w-sidebar shrink-0 flex-col border-r border-hairline bg-sidebar px-3.5 pb-4"
    >
      <div className="app-drag flex h-topline shrink-0 items-center pt-topline-pad pl-1">
        {isDesktop ? <span className="h-3 w-window-buttons shrink-0" aria-hidden="true" /> : null}
        <span className="flex-1" />
        <IconButton label="Hide sidebar" onClick={onToggleSidebar} className="-mr-2">
          <SidebarToggleGlyph />
        </IconButton>
      </div>

      <nav aria-label="Places" className="flex shrink-0 flex-col gap-0.5 pt-6">
        {places.map((item) => {
          const active = place === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => onSelectPlace(item.id)}
              className={`relative flex h-place w-full shrink-0 items-center gap-2 rounded-row px-3 text-left text-ui transition-colors duration-120 ease-(--ease-out-quick) ${
                active ? "bg-soft font-medium text-fg" : "text-icon hover:bg-faint"
              }`}
            >
              {active ? (
                <span
                  aria-hidden="true"
                  className="absolute top-2 bottom-2 left-0 w-0.5 rounded-full bg-accent"
                />
              ) : null}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.count > 0 ? (
                <span
                  className={`tabular shrink-0 font-normal ${
                    item.countIsUnread ? "text-accent" : "text-muted"
                  }`}
                >
                  {item.count.toLocaleString()}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      <div className="no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        {teams.length > 0 ? (
          <nav aria-label="Teams" className="flex shrink-0 flex-col gap-0.5 pt-7">
            <h2 className="shrink-0 pb-1.5 pl-3 text-label text-muted">Teams</h2>
            {teams.map((team) => {
              const collapsed = collapsedTeams.has(team.id);
              return (
                <div key={team.id} className="mb-1">
                  <button
                    type="button"
                    aria-expanded={!collapsed}
                    onClick={() => toggleTeam(team.id)}
                    className="flex h-account w-full items-center gap-1.5 rounded-row px-3 text-left text-ui text-secondary transition-colors hover:bg-faint hover:text-fg"
                  >
                    {collapsed ? (
                      <ChevronRight className="size-3.5 shrink-0 text-muted" strokeWidth={2.2} />
                    ) : (
                      <ChevronDown className="size-3.5 shrink-0 text-muted" strokeWidth={2.2} />
                    )}
                    <span className="min-w-0 flex-1 truncate">{team.name}</span>
                  </button>
                  {!collapsed ? (
                    <div className="mt-0.5 space-y-0.5 pl-3">
                      {team.channels.map((channel) => {
                        const isActive = place === "channel" && activeChannelId === channel.id;
                        return (
                          <button
                            key={channel.id}
                            type="button"
                            aria-current={isActive ? "page" : undefined}
                            onClick={() => onSelectChannel(channel.id)}
                            className={`flex h-account w-full items-center gap-2 rounded-row px-3 text-left text-ui transition-colors ${
                              isActive
                                ? "bg-soft font-medium text-fg"
                                : "text-secondary hover:bg-faint hover:text-fg"
                            }`}
                          >
                            <Hash className="size-3.5 shrink-0 text-muted" strokeWidth={2.2} />
                            <span className="min-w-0 flex-1 truncate">{channel.name}</span>
                            {channel.unreadCount > 0 ? (
                              <span className="tabular shrink-0 font-normal text-accent">
                                {channel.unreadCount}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </nav>
        ) : null}

        {accounts.length > 1 ? (
          <nav aria-label="Accounts" className="flex shrink-0 flex-col gap-0.5 pt-7">
            <h2 className="shrink-0 pb-1.5 pl-3 text-label text-muted">Accounts</h2>
            {accounts.map((account) => {
              const label = account.tenantName ?? account.displayName;
              return (
                <button
                  key={account.tenantId}
                  type="button"
                  aria-pressed={account.active}
                  onClick={() => onSwitchAccount(account.tenantId)}
                  className={`flex h-account w-full shrink-0 items-center gap-2 rounded-row px-3 text-left text-ui transition-colors ${
                    account.active ? "bg-soft font-medium text-fg" : "text-secondary hover:bg-faint"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate" title={account.upn}>
                    {label}
                  </span>
                </button>
              );
            })}
          </nav>
        ) : null}
      </div>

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
            className="flex h-place w-full shrink-0 items-center gap-2 rounded-row bg-soft px-3 text-left text-ui font-medium text-fg transition-colors duration-120 ease-(--ease-out-quick) hover:bg-faint"
            data-update-ready=""
          >
            <ArrowUpCircle
              size={15}
              strokeWidth={2}
              className="shrink-0 text-accent"
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 truncate">Restart to update</span>
          </button>
        </div>
      ) : null}

      {activeAccount !== null ? (
        <div className="relative mt-2 shrink-0 border-t border-hairline pt-3">
          {statusMenuOpen ? (
            <div className="absolute right-0 bottom-full left-0 z-30 mb-1.5 rounded-popover border border-popover-border bg-popover p-1.5 shadow-popover">
              {AVAILABILITY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setStatusMenuOpen(false);
                    onSetAvailability(opt.value);
                  }}
                  className="flex h-8 w-full items-center gap-2.5 rounded-row px-2.5 text-left text-label text-fg hover:bg-popover-chosen"
                >
                  <span className={`size-2 shrink-0 rounded-full ${opt.dot}`} />
                  <span className="truncate">{opt.label}</span>
                </button>
              ))}
            </div>
          ) : null}
          <button
            type="button"
            aria-expanded={statusMenuOpen}
            onClick={() => setStatusMenuOpen((open) => !open)}
            className="group flex w-full items-center gap-2.5 rounded-row px-2 py-1.5 text-left transition-colors duration-120 ease-(--ease-out-quick) hover:bg-faint"
          >
            <SenderAvatar
              label={activeAccount.displayName}
              seed={activeAccount.skypeId}
              own
              size={28}
              availability={selfAvailability}
              ringSurface="sidebar"
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-row font-medium text-fg">
                {activeAccount.displayName}
              </div>
              <div className="truncate text-row-meta text-secondary">
                {labelForAvailability(selfAvailability)}
              </div>
            </div>
            <ChevronsUpDown
              size={14}
              strokeWidth={2}
              className="shrink-0 text-muted opacity-0 transition-opacity group-hover:opacity-100"
            />
          </button>
        </div>
      ) : null}
    </aside>
  );
}
