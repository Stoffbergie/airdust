import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useState } from "react";

import { isAllDayLike } from "@airdust/shared/calendarLayout";

import {
  formatCalendarPeriodHeading,
  formatDateKeyParts,
  getCalendarMonthMeta,
} from "../lib/calendarDates.ts";
import { recomputeVisibleOverlapColumns } from "../lib/calendarGridLayout.ts";
import type {
  AccountSummary,
  CalendarEventItem,
  CalendarViewMode,
  RsvpStatus,
} from "../lib/workspaceTypes.ts";
import { CalendarDayGrid } from "./CalendarDayGrid.tsx";
import { CalendarPeriodGrid } from "./CalendarPeriodGrid.tsx";
import { CalendarSidebarPane } from "./CalendarSidebarPane.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { IconTooltip } from "./ui/icon-tooltip.tsx";
import { SegmentedTabs } from "./ui/segmented-tabs.tsx";

interface CalendarAgendaViewProps {
  readonly nowMs: number;
  readonly useUtc?: boolean | undefined;
  readonly todayDayOfMonth: number;
  readonly selectedDay: number;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly accounts?: ReadonlyArray<AccountSummary> | undefined;
  readonly onSelectDay: (day: number) => void;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onOpenEventModal: (eventId: string) => void;
  readonly onOpenSearch: () => void;
}

const VIEW_OPTIONS: ReadonlyArray<{ readonly value: CalendarViewMode; readonly label: string }> = [
  { value: "day", label: "Day" },
  { value: "work-week", label: "Work Week" },
  { value: "week", label: "Week" },
];

function matchesVisibleCalendars(
  ev: CalendarEventItem,
  visibleCals: { readonly work: boolean; readonly personal: boolean; readonly teams: boolean },
  hiddenAccountIds: ReadonlySet<string>,
  useRealCalendars: boolean,
): boolean {
  if (useRealCalendars) {
    if (ev.owningAccounts.length === 0) return true;
    return ev.owningAccounts.some((accId) => !hiddenAccountIds.has(accId));
  }
  if (visibleCals[ev.calendarId]) return true;
  if (visibleCals.teams && ev.owningAccounts.some((acc) => acc.startsWith("teams:"))) return true;
  if (visibleCals.work && ev.owningAccounts.some((acc) => acc.includes("work"))) return true;
  if (visibleCals.personal && ev.owningAccounts.some((acc) => acc.includes("personal")))
    return true;
  return false;
}

function stepForViewMode(viewMode: CalendarViewMode): number {
  return viewMode === "day" ? 1 : 7;
}

function CalendarHeaderBar(props: {
  readonly nowMs: number;
  readonly useUtc: boolean;
  readonly viewMode: CalendarViewMode;
  readonly selectedDay: number;
  readonly todayDayOfMonth: number;
  readonly onSelectDay: (day: number) => void;
  readonly onChangeViewMode: (mode: CalendarViewMode) => void;
  readonly onOpenSearch: () => void;
}) {
  const meta = getCalendarMonthMeta(props.nowMs, props.useUtc);
  const step = stepForViewMode(props.viewMode);
  const heading = formatCalendarPeriodHeading({
    nowMs: props.nowMs,
    selectedDay: props.selectedDay,
    viewMode: props.viewMode,
    useUtc: props.useUtc,
  });

  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-hairline px-[26px]">
      <div className="flex min-w-0 items-center gap-2.5">
        <h2 className="truncate text-[17px] font-[650] tracking-[-0.02em] whitespace-nowrap text-ink">
          {heading}
        </h2>
        <div className="inline-flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => props.onSelectDay(Math.max(1, props.selectedDay - step))}
            aria-label="Previous"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
          >
            <ChevronLeft size={14} strokeWidth={2.1} />
          </button>
          <ActionButton
            tone="secondary"
            size="sm"
            onClick={() => props.onSelectDay(props.todayDayOfMonth)}
          >
            Today
          </ActionButton>
          <button
            type="button"
            onClick={() => props.onSelectDay(Math.min(meta.daysInMonth, props.selectedDay + step))}
            aria-label="Next"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
          >
            <ChevronRight size={14} strokeWidth={2.1} />
          </button>
        </div>
      </div>

      <div className="inline-flex shrink-0 items-center gap-2">
        <SegmentedTabs
          value={props.viewMode}
          onChange={props.onChangeViewMode}
          options={VIEW_OPTIONS}
          ariaLabel="Calendar view mode"
        />
        <IconTooltip label="Search calendar" shortcut="⌘K">
          <button
            type="button"
            onClick={props.onOpenSearch}
            aria-label="Search calendar"
            className="airdust-press inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
          >
            <Search size={15.5} strokeWidth={1.85} />
          </button>
        </IconTooltip>
      </div>
    </header>
  );
}

function useCalendarVisibilityState() {
  const [visibleCals, setVisibleCals] = useState({ work: true, personal: true, teams: true });
  const [hiddenAccountIds, setHiddenAccountIds] = useState<ReadonlySet<string>>(() => new Set());
  const toggleCal = (key: "work" | "personal" | "teams") => {
    setVisibleCals((prev) => ({ ...prev, [key]: !prev[key] }));
  };
  const toggleAccountCal = (accountId: string) => {
    setHiddenAccountIds((prev) => {
      const next = new Set(prev);
      if (next.has(accountId)) next.delete(accountId);
      else next.add(accountId);
      return next;
    });
  };
  const setAccountsVisible = (accountIds: ReadonlyArray<string>, visible: boolean) => {
    setHiddenAccountIds((prev) => {
      const next = new Set(prev);
      for (const id of accountIds) {
        if (visible) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };
  return { visibleCals, hiddenAccountIds, toggleCal, toggleAccountCal, setAccountsVisible };
}

/** Multi-calendar Day/Work Week/Week view (default Week) with per-calendar colors. */
export function CalendarAgendaView({
  nowMs,
  useUtc = true,
  todayDayOfMonth,
  selectedDay,
  events,
  accounts,
  onSelectDay,
  rsvpById,
  onOpenEventModal,
  onOpenSearch,
}: CalendarAgendaViewProps) {
  const { visibleCals, hiddenAccountIds, toggleCal, toggleAccountCal, setAccountsVisible } =
    useCalendarVisibilityState();
  const [viewMode, setViewMode] = useState<CalendarViewMode>("week");
  const accountList = accounts ?? [];
  const accountsById = new Map(accountList.map((acc) => [acc.id, acc]));
  const useRealCalendars = accountList.some(
    (a) =>
      a.source === "calendar" &&
      a.enabled &&
      a.id !== "calendar:work" &&
      a.id !== "calendar:personal",
  );

  const monthMeta = getCalendarMonthMeta(nowMs, useUtc);
  const selectedDateKey = formatDateKeyParts(monthMeta.year, monthMeta.monthIndex, selectedDay);
  const filteredEvents = events.filter((ev) =>
    matchesVisibleCalendars(ev, visibleCals, hiddenAccountIds, useRealCalendars),
  );
  const selectedDayEvents = filteredEvents.filter((ev) => ev.dateKey === selectedDateKey);
  const allDayEvents = selectedDayEvents.filter(isAllDayLike);
  const timedEvents = recomputeVisibleOverlapColumns(
    selectedDayEvents.filter((ev) => !isAllDayLike(ev)),
  );
  const dayEvents = [...allDayEvents, ...timedEvents];

  return (
    <>
      <CalendarSidebarPane
        nowMs={nowMs}
        useUtc={useUtc}
        todayDayOfMonth={todayDayOfMonth}
        selectedDay={selectedDay}
        events={filteredEvents}
        accounts={accounts}
        onSelectDay={onSelectDay}
        visibleCals={visibleCals}
        hiddenAccountIds={hiddenAccountIds}
        onToggleCal={toggleCal}
        onToggleAccountCal={toggleAccountCal}
        onSetAccountsVisible={setAccountsVisible}
      />

      <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
        <CalendarHeaderBar
          nowMs={nowMs}
          useUtc={useUtc}
          viewMode={viewMode}
          selectedDay={selectedDay}
          todayDayOfMonth={todayDayOfMonth}
          onSelectDay={onSelectDay}
          onChangeViewMode={setViewMode}
          onOpenSearch={onOpenSearch}
        />

        {viewMode !== "day" ? (
          <CalendarPeriodGrid
            nowMs={nowMs}
            useUtc={useUtc}
            todayDayOfMonth={todayDayOfMonth}
            viewMode={viewMode}
            selectedDay={selectedDay}
            events={filteredEvents}
            accountsById={accountsById}
            hiddenAccountIds={hiddenAccountIds}
            rsvpById={rsvpById}
            onOpenEventModal={onOpenEventModal}
            onSelectDay={(day) => {
              onSelectDay(day);
              setViewMode("day");
            }}
          />
        ) : (
          <CalendarDayGrid
            nowMs={nowMs}
            useUtc={useUtc}
            todayDayOfMonth={todayDayOfMonth}
            selectedDay={selectedDay}
            dayEvents={dayEvents}
            accountsById={accountsById}
            hiddenAccountIds={hiddenAccountIds}
            rsvpById={rsvpById}
            onOpenEventModal={onOpenEventModal}
          />
        )}
      </main>
    </>
  );
}
