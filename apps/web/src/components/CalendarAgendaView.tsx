import { useState } from "react";

import { isAllDayLike } from "@airdust/shared/calendarLayout";

import { recomputeVisibleOverlapColumns } from "../lib/calendarGridLayout.ts";
import type {
  AccountSummary,
  CalendarEventItem,
  CalendarViewMode,
  RsvpStatus,
} from "../lib/workspaceTypes.ts";
import { CalendarDayGrid } from "./CalendarDayGrid.tsx";
import { CalendarHeaderBar } from "./CalendarHeaderBar.tsx";
import { CalendarPeriodGrid } from "./CalendarPeriodGrid.tsx";
import { CalendarSidebarPane } from "./CalendarSidebarPane.tsx";

interface CalendarAgendaViewProps {
  readonly nowMs: number;
  readonly useUtc: boolean;
  readonly todayDateKey: string;
  readonly selectedDateKey: string;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly accounts?: ReadonlyArray<AccountSummary> | undefined;
  readonly onSelectDate: (dateKey: string) => void;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onOpenEventModal: (eventId: string) => void;
  readonly onOpenSearch: () => void;
}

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
  useUtc,
  todayDateKey,
  selectedDateKey,
  events,
  accounts,
  onSelectDate,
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

  const filteredEvents = events.filter((ev) =>
    matchesVisibleCalendars(ev, visibleCals, hiddenAccountIds, useRealCalendars),
  );
  const datesWithEvents = new Set(events.map((ev) => ev.dateKey));
  const selectedDayEvents = filteredEvents.filter((ev) => ev.dateKey === selectedDateKey);
  const allDayEvents = selectedDayEvents.filter(isAllDayLike);
  const timedEvents = recomputeVisibleOverlapColumns(
    selectedDayEvents.filter((ev) => !isAllDayLike(ev)),
  );
  const dayEvents = [...allDayEvents, ...timedEvents];

  return (
    <>
      <CalendarSidebarPane
        todayDateKey={todayDateKey}
        selectedDateKey={selectedDateKey}
        events={filteredEvents}
        accounts={accounts}
        onSelectDate={onSelectDate}
        visibleCals={visibleCals}
        hiddenAccountIds={hiddenAccountIds}
        onToggleCal={toggleCal}
        onToggleAccountCal={toggleAccountCal}
        onSetAccountsVisible={setAccountsVisible}
      />

      <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
        <CalendarHeaderBar
          viewMode={viewMode}
          selectedDateKey={selectedDateKey}
          todayDateKey={todayDateKey}
          onSelectDate={onSelectDate}
          onChangeViewMode={setViewMode}
          onOpenSearch={onOpenSearch}
        />

        {viewMode !== "day" ? (
          <CalendarPeriodGrid
            nowMs={nowMs}
            useUtc={useUtc}
            todayDateKey={todayDateKey}
            viewMode={viewMode}
            selectedDateKey={selectedDateKey}
            events={filteredEvents}
            datesWithEvents={datesWithEvents}
            accountsById={accountsById}
            hiddenAccountIds={hiddenAccountIds}
            rsvpById={rsvpById}
            onOpenEventModal={onOpenEventModal}
            onSelectDate={(dateKey) => {
              onSelectDate(dateKey);
              setViewMode("day");
            }}
          />
        ) : (
          <CalendarDayGrid
            nowMs={nowMs}
            useUtc={useUtc}
            todayDateKey={todayDateKey}
            selectedDateKey={selectedDateKey}
            dayEvents={dayEvents}
            datesWithEvents={datesWithEvents}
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
