import type {
  Account,
  Availability,
  ScopeCounts,
  SettableAvailability,
  Team,
} from "@teamdust/contracts";
import { initialsFromLabel } from "@teamdust/shared/avatarMri";
import {
  Bell,
  Bookmark,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  Hash,
  Inbox,
  MessageSquare,
  Search,
  Sparkles,
} from "lucide-react";
import { useState } from "react";

export type Place =
  | "chats"
  | "unread"
  | "activity"
  | "saved"
  | "snoozed"
  | "calendar"
  | "search"
  | "channel";

interface NavRailProps {
  readonly place: Place;
  readonly activeChannelId: string | null;
  readonly counts: ScopeCounts | null;
  readonly teams: ReadonlyArray<Team>;
  readonly accounts: ReadonlyArray<Account>;
  readonly selfAvailability: Availability;
  readonly onSelectPlace: (place: Place) => void;
  readonly onSelectChannel: (channelId: string) => void;
  readonly onSwitchAccount: (tenantId: string) => void;
  readonly onSetAvailability: (availability: SettableAvailability) => void;
  readonly onOpenPalette: () => void;
}

const PRESENCE_DOT: Record<Availability, string> = {
  Available: "bg-emerald-500",
  Busy: "bg-rose-500",
  DoNotDisturb: "bg-rose-600",
  BeRightBack: "bg-amber-500",
  Away: "bg-amber-400",
  Offline: "bg-zinc-400",
  PresenceUnknown: "bg-zinc-400",
};

const SETTABLE_STATUSES: ReadonlyArray<{
  readonly value: SettableAvailability;
  readonly label: string;
}> = [
  { value: "Available", label: "Available" },
  { value: "Busy", label: "Busy" },
  { value: "DoNotDisturb", label: "Do not disturb" },
  { value: "BeRightBack", label: "Be right back" },
  { value: "Away", label: "Away" },
  { value: "Offline", label: "Appear offline" },
];

export function NavRail({
  place,
  activeChannelId,
  counts,
  teams,
  accounts,
  selfAvailability,
  onSelectPlace,
  onSelectChannel,
  onSwitchAccount,
  onSetAvailability,
  onOpenPalette,
}: NavRailProps) {
  const [collapsedTeams, setCollapsedTeams] = useState<Readonly<Record<string, boolean>>>({});
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const activeAccount = accounts.find((acc) => acc.active) ?? accounts[0] ?? null;

  const toggleTeam = (teamId: string) => {
    setCollapsedTeams((prev) => ({ ...prev, [teamId]: !prev[teamId] }));
  };

  const navItems: ReadonlyArray<{
    readonly id: Place;
    readonly label: string;
    readonly icon: React.ReactNode;
    readonly badge?: number | undefined;
  }> = [
    {
      id: "chats",
      label: "Chats",
      icon: <MessageSquare className="size-4" />,
      badge: counts?.unreadChats,
    },
    {
      id: "unread",
      label: "Unread",
      icon: <Inbox className="size-4" />,
      badge: (counts?.unreadChats ?? 0) + (counts?.unreadChannels ?? 0),
    },
    {
      id: "activity",
      label: "Activity",
      icon: <Bell className="size-4" />,
      badge: counts?.unreadActivity,
    },
    {
      id: "saved",
      label: "Saved",
      icon: <Bookmark className="size-4" />,
      badge: counts?.savedCount,
    },
    {
      id: "snoozed",
      label: "Snoozed",
      icon: <Clock className="size-4" />,
      badge: counts?.snoozedCount,
    },
    {
      id: "calendar",
      label: "Calendar",
      icon: <Calendar className="size-4" />,
      badge: counts?.upcomingMeetingsToday,
    },
    {
      id: "search",
      label: "Search",
      icon: <Search className="size-4" />,
    },
  ];

  return (
    <nav
      aria-label="Workspace navigation"
      className="flex h-full w-56 shrink-0 flex-col border-r border-[var(--hairline)] bg-[var(--faint)] select-none"
    >
      <div className="flex items-center justify-between px-3.5 pt-4 pb-2.5">
        <span className="text-[14px] font-semibold tracking-tight text-[var(--fg)]">Teamdust</span>
        <button
          type="button"
          onClick={onOpenPalette}
          aria-label="Open command palette"
          className="rounded-md p-1.5 text-[var(--icon)] transition-colors hover:bg-[var(--soft)] hover:text-[var(--fg)]"
        >
          <Sparkles className="size-3.5" />
        </button>
      </div>

      <div className="space-y-0.5 px-2">
        {navItems.map((item) => {
          const selected = place === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectPlace(item.id)}
              className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors ${
                selected
                  ? "bg-[var(--open)] font-medium text-[var(--fg)]"
                  : "text-[var(--secondary)] hover:bg-[var(--soft)] hover:text-[var(--fg)]"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <span className={selected ? "text-[var(--fg)]" : "text-[var(--icon)]"}>
                  {item.icon}
                </span>
                {item.label}
              </span>
              {item.badge !== undefined && item.badge > 0 ? (
                <span className="text-[11px] font-medium tabular-nums text-[var(--muted)]">
                  {item.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="mt-4 flex-1 overflow-y-auto px-2 pb-3">
        <div className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wider text-[var(--muted)] uppercase">
          Teams
        </div>
        {teams.length === 0 ? (
          <p className="px-2.5 text-xs text-[var(--muted)]">No teams synced</p>
        ) : (
          <div className="space-y-1">
            {teams.map((team) => {
              const collapsed = collapsedTeams[team.id] === true;
              return (
                <div key={team.id}>
                  <button
                    type="button"
                    onClick={() => toggleTeam(team.id)}
                    className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[13px] font-medium text-[var(--fg-read)] hover:bg-[var(--soft)]"
                  >
                    {collapsed ? (
                      <ChevronRight className="size-3.5 shrink-0 text-[var(--icon)]" />
                    ) : (
                      <ChevronDown className="size-3.5 shrink-0 text-[var(--icon)]" />
                    )}
                    <span className="truncate">{team.name}</span>
                  </button>
                  {!collapsed ? (
                    <div className="mt-0.5 space-y-0.5 pl-4">
                      {team.channels.map((channel) => {
                        const selected = place === "channel" && activeChannelId === channel.id;
                        return (
                          <button
                            key={channel.id}
                            type="button"
                            onClick={() => onSelectChannel(channel.id)}
                            className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-[13px] transition-colors ${
                              selected
                                ? "bg-[var(--open)] font-medium text-[var(--fg)]"
                                : "text-[var(--secondary)] hover:bg-[var(--soft)] hover:text-[var(--fg)]"
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <Hash className="size-3.5 shrink-0 text-[var(--icon)]" />
                              <span className="truncate">{channel.name}</span>
                            </span>
                            {channel.unreadCount > 0 ? (
                              <span className="text-[11px] font-medium tabular-nums text-[var(--fg)]">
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
          </div>
        )}
      </div>

      {activeAccount !== null ? (
        <div className="relative border-t border-[var(--hairline)] p-2">
          <button
            type="button"
            onClick={() => setAccountMenuOpen((open) => !open)}
            className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-[var(--soft)]"
          >
            <div className="relative flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--soft)] text-[11px] font-semibold text-[var(--fg)]">
              {initialsFromLabel(activeAccount.displayName)}
              <span
                className={`absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-[var(--faint)] ${PRESENCE_DOT[selfAvailability]}`}
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12.5px] font-medium text-[var(--fg)]">
                {activeAccount.tenantName ?? activeAccount.displayName}
              </div>
              <div className="truncate text-[11px] text-[var(--muted)]">{activeAccount.upn}</div>
            </div>
          </button>

          {accountMenuOpen ? (
            <div className="absolute right-2 bottom-14 left-2 z-30 rounded-lg border border-[var(--popover-border)] bg-[var(--popover)] p-1.5 shadow-[var(--shadow-popover)]">
              <div className="px-2 py-1 text-[10.5px] font-semibold tracking-wider text-[var(--muted)] uppercase">
                Status
              </div>
              {SETTABLE_STATUSES.map((status) => (
                <button
                  key={status.value}
                  type="button"
                  onClick={() => {
                    onSetAvailability(status.value);
                    setAccountMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[12.5px] text-[var(--fg-body)] hover:bg-[var(--soft)]"
                >
                  <span className={`size-2 rounded-full ${PRESENCE_DOT[status.value]}`} />
                  <span className="flex-1">{status.label}</span>
                  {selfAvailability === status.value ? (
                    <span className="text-[11px] text-[var(--muted)]">active</span>
                  ) : null}
                </button>
              ))}
              {accounts.length > 1 ? (
                <>
                  <div className="my-1 border-t border-[var(--hairline)]" />
                  <div className="px-2 py-1 text-[10.5px] font-semibold tracking-wider text-[var(--muted)] uppercase">
                    Accounts
                  </div>
                  {accounts.map((acc) => (
                    <button
                      key={acc.tenantId}
                      type="button"
                      onClick={() => {
                        onSwitchAccount(acc.tenantId);
                        setAccountMenuOpen(false);
                      }}
                      className="flex w-full flex-col rounded px-2 py-1 text-left hover:bg-[var(--soft)]"
                    >
                      <span className="text-[12.5px] font-medium text-[var(--fg)]">
                        {acc.tenantName ?? acc.displayName}
                        {acc.active ? " · current" : ""}
                      </span>
                      <span className="truncate text-[11px] text-[var(--muted)]">{acc.upn}</span>
                    </button>
                  ))}
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </nav>
  );
}
