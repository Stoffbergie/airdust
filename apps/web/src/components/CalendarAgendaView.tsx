import { useState } from "react";

import { isAllDayLike } from "@airdust/shared/calendarLayout";

import { toDateKey } from "../lib/calendarDates.ts";
import { isWritableCalendar } from "../lib/calendarEventDraft.ts";
import { recomputeVisibleOverlapColumns } from "../lib/calendarGridLayout.ts";
import { matchesVisibleCalendars, type useCalendarVisibility } from "../lib/calendarVisibility.ts";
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
  readonly hasFailed: boolean;
  readonly accounts?: ReadonlyArray<AccountSummary> | undefined;
  readonly viewMode: CalendarViewMode;
  readonly visibility: ReturnType<typeof useCalendarVisibility>;
  readonly onSelectDate: (dateKey: string) => void;
  readonly onChangeViewMode: (mode: CalendarViewMode) => void;
  readonly onOpenEventModal: (eventId: string) => void;
  readonly onOpenSearch: () => void;
  readonly canWrite: boolean;
  readonly onAllowWriteback: () => Promise<boolean>;
  readonly onSaveEvent: (input: CalendarEventMutationInput) => Promise<boolean>;
}

function isRealCalendar(account: AccountSummary): boolean {
  const isSample = account.id === "calendar:work" || account.id === "calendar:personal";
  return account.source === "calendar" && account.enabled && !isSample;
}

function layoutDay(events: ReadonlyArray<CalendarEventItem>): Array<CalendarEventItem> {
  const timedEvents = events.filter((ev) => !isAllDayLike(ev));
  return [...events.filter(isAllDayLike), ...recomputeVisibleOverlapColumns(timedEvents)];
}

/** Multi-calendar Day/Work Week/Week view (default Week) with per-calendar colors. */
export function CalendarAgendaView(props: CalendarAgendaViewProps) {
  const { nowMs, useUtc, todayDateKey, selectedDateKey, viewMode, events, accounts } = props;
  const { onSelectDate, onChangeViewMode, onOpenEventModal } = props;
  const { visibleCals, hiddenAccountIds, toggleCal, toggleAccountCal, setAccountsVisible } =
    props.visibility;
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
          onChangeViewMode={onChangeViewMode}
          onOpenSearch={props.onOpenSearch}
          onNewEvent={writableCalendars.length > 0 ? () => setCreating(true) : undefined}
        />

        {props.hasFailed && (
          <p className="px-6 py-7 text-center text-[13px] text-ink-muted">
            Your calendar could not be loaded.
          </p>
        )}
        {!props.hasFailed && viewMode !== "day" && (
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
              onChangeViewMode("day");
            }}
          />
        )}
        {!props.hasFailed && viewMode === "day" && (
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
