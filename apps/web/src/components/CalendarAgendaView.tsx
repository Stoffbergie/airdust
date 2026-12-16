import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useState } from "react";

import {
  formatCalendarDayHeading,
  formatDateKeyParts,
  getCalendarMonthMeta,
  getIsoWeekNumber,
} from "../lib/calendarDates.ts";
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
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus, proposedSlotLabel?: string) => void;
  readonly onOpenEventModal: (eventId: string) => void;
  readonly onOpenSearch: () => void;
}

const VIEW_OPTIONS: ReadonlyArray<{ readonly value: CalendarViewMode; readonly label: string }> = [
  { value: "day", label: "Day" },
  { value: "3day", label: "3-Day" },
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

function recomputeVisibleOverlapColumns(
  dayEvents: ReadonlyArray<CalendarEventItem>,
): Array<CalendarEventItem> {
  const sorted = [...dayEvents].sort(
    (a, b) => a.startHour - b.startHour || b.durationMinutes - a.durationMinutes,
  );
  const clusters: Array<Array<CalendarEventItem>> = [];
  let current: Array<CalendarEventItem> = [];
  let clusterEnd = -1;
  for (const ev of sorted) {
    const end = ev.startHour + ev.durationMinutes / 60;
    if (current.length > 0 && ev.startHour < clusterEnd) {
      current.push(ev);
      clusterEnd = Math.max(clusterEnd, end);
    } else {
      if (current.length > 0) clusters.push(current);
      current = [ev];
      clusterEnd = end;
    }
  }
  if (current.length > 0) clusters.push(current);

  const out: Array<CalendarEventItem> = [];
  for (const cluster of clusters) {
    const colEnds: Array<number> = [];
    const assigned: Array<{ readonly ev: CalendarEventItem; readonly col: number }> = [];
    for (const ev of cluster) {
      let col = colEnds.findIndex((end) => end <= ev.startHour);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(ev.startHour + ev.durationMinutes / 60);
      } else {
        colEnds[col] = ev.startHour + ev.durationMinutes / 60;
      }
      assigned.push({ ev, col });
    }
    const cols = Math.max(1, colEnds.length);
    for (const entry of assigned) {
      out.push({
        ...entry.ev,
        conflictColumn: entry.col,
        conflictColumns: cols,
      });
    }
  }
  return out;
}

function stepForViewMode(viewMode: CalendarViewMode): number {
  if (viewMode === "3day") return 3;
  if (viewMode === "week") return 7;
  return 1;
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
  const weekNum = getIsoWeekNumber(props.nowMs, props.selectedDay, props.useUtc);
  const step = stepForViewMode(props.viewMode);

  return (
    <header className="flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-hairline px-[26px]">
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="truncate text-[17px] font-[650] tracking-[-0.02em] whitespace-nowrap text-ink">
            {formatCalendarDayHeading(props.nowMs, props.selectedDay, props.useUtc)}
          </h2>
          <span className="shrink-0 text-[12px] whitespace-nowrap text-ink-muted tabular-nums">
            W{String(weekNum)}
          </span>
        </div>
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
            onClick={() => {
              props.onSelectDay(props.todayDayOfMonth);
              props.onChangeViewMode("day");
            }}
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
  return { visibleCals, hiddenAccountIds, toggleCal, toggleAccountCal };
}

/** Multi-calendar Day/3-Day/Week view matching Doop `06` with filter-aware conflict layout. */
export function CalendarAgendaView({
  nowMs,
  useUtc = true,
  todayDayOfMonth,
  selectedDay,
  events,
  accounts,
  onSelectDay,
  rsvpById,
  onChangeRsvp,
  onOpenEventModal,
  onOpenSearch,
}: CalendarAgendaViewProps) {
  const { visibleCals, hiddenAccountIds, toggleCal, toggleAccountCal } =
    useCalendarVisibilityState();
  const [viewMode, setViewMode] = useState<CalendarViewMode>("day");
  const useRealCalendars = (accounts ?? []).some(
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
  const allDayEvents = selectedDayEvents.filter((ev) => ev.isAllDay);
  const timedEvents = recomputeVisibleOverlapColumns(
    selectedDayEvents.filter((ev) => !ev.isAllDay),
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
        onSelectDay={(day) => {
          onSelectDay(day);
          setViewMode("day");
        }}
        visibleCals={visibleCals}
        hiddenAccountIds={hiddenAccountIds}
        onToggleCal={toggleCal}
        onToggleAccountCal={toggleAccountCal}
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
          <div className="flex-1 overflow-y-auto">
            <CalendarPeriodGrid
              nowMs={nowMs}
              useUtc={useUtc}
              todayDayOfMonth={todayDayOfMonth}
              viewMode={viewMode}
              selectedDay={selectedDay}
              events={filteredEvents}
              rsvpById={rsvpById}
              onOpenEventModal={onOpenEventModal}
              onSelectDay={(day) => {
                onSelectDay(day);
                setViewMode("day");
              }}
            />
          </div>
        ) : (
          <CalendarDayGrid
            nowMs={nowMs}
            useUtc={useUtc}
            todayDayOfMonth={todayDayOfMonth}
            selectedDay={selectedDay}
            dayEvents={dayEvents}
            rsvpById={rsvpById}
            onProposeEvent={(inviteId) => onChangeRsvp(inviteId, "proposed")}
            onOpenEventModal={onOpenEventModal}
          />
        )}
      </main>
    </>
  );
}
