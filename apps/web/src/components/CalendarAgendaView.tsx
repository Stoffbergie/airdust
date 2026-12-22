import { useState } from "react";

import { isAllDayLike } from "@airdust/shared/calendarLayout";

import { toDateKey } from "../lib/calendarDates.ts";
import { isWritableCalendar } from "../lib/calendarEventDraft.ts";
import { recomputeVisibleOverlapColumns } from "../lib/calendarGridLayout.ts";
import type {
  AccountSummary,
  CalendarEventItem,
  CalendarEventMutationInput,
  CalendarViewMode,
} from "../lib/workspaceTypes.ts";
import { CalendarDayGrid } from "./CalendarDayGrid.tsx";
import { CalendarHeaderBar } from "./CalendarHeaderBar.tsx";
import { CalendarNewEvent } from "./CalendarNewEvent.tsx";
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
  readonly onOpenEventModal: (eventId: string) => void;
  readonly onOpenSearch: () => void;
  readonly canWrite: boolean;
  readonly onAllowWriteback: () => Promise<boolean>;
  readonly onSaveEvent: (input: CalendarEventMutationInput) => Promise<boolean>;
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

function isRealCalendar(account: AccountSummary): boolean {
  const isSample = account.id === "calendar:work" || account.id === "calendar:personal";
  return account.source === "calendar" && account.enabled && !isSample;
}

function layoutDay(events: ReadonlyArray<CalendarEventItem>): Array<CalendarEventItem> {
  const timedEvents = events.filter((ev) => !isAllDayLike(ev));
  return [...events.filter(isAllDayLike), ...recomputeVisibleOverlapColumns(timedEvents)];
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
export function CalendarAgendaView(props: CalendarAgendaViewProps) {
  const { nowMs, useUtc, todayDateKey, selectedDateKey, events, accounts } = props;
  const { onSelectDate, onOpenEventModal } = props;
  const { visibleCals, hiddenAccountIds, toggleCal, toggleAccountCal, setAccountsVisible } =
    useCalendarVisibilityState();
  const [viewMode, setViewMode] = useState<CalendarViewMode>("week");
  const [creating, setCreating] = useState(false);
  const accountList = accounts ?? [];
  const writableCalendars = accountList.filter(isWritableCalendar);
  const accountsById = new Map(accountList.map((acc) => [acc.id, acc]));
  const useRealCalendars = accountList.some(isRealCalendar);

  const filteredEvents = events.filter((ev) =>
    matchesVisibleCalendars(ev, visibleCals, hiddenAccountIds, useRealCalendars),
  );
  const datesWithEvents = new Set(events.map((ev) => ev.dateKey));
  const dayEvents = layoutDay(filteredEvents.filter((ev) => ev.dateKey === selectedDateKey));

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
          onOpenSearch={props.onOpenSearch}
          onNewEvent={writableCalendars.length > 0 ? () => setCreating(true) : undefined}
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
            onOpenEventModal={onOpenEventModal}
          />
        )}
      </main>
      {creating && (
        <CalendarNewEvent
          nowMs={nowMs}
          useUtc={useUtc}
          dateKey={selectedDateKey}
          todayDateKey={todayDateKey}
          calendars={writableCalendars}
          canWrite={props.canWrite}
          onAllowWriteback={props.onAllowWriteback}
          onSave={props.onSaveEvent}
          onCreated={({ accountId, startAt }) => {
            setCreating(false);
            if (accountId !== undefined) setAccountsVisible([accountId], true);
            if (startAt !== undefined) onSelectDate(toDateKey(startAt, useUtc));
          }}
          onClose={() => setCreating(false)}
        />
      )}
    </>
  );
}
