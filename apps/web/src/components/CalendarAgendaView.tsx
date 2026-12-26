import { useState } from "react";

import { isAllDayLike } from "@airdust/shared/calendarLayout";

import { toDateKey } from "../lib/calendarDates.ts";
import { isWritableCalendar } from "../lib/calendarEventDraft.ts";
import { recomputeVisibleOverlapColumns } from "../lib/calendarGridLayout.ts";
import { filterVisibleEvents, type useCalendarVisibility } from "../lib/calendarVisibility.ts";
import type { EventFormTarget } from "../lib/event/eventForm.ts";
import { rememberCalendar, startNewEvent } from "../lib/event/newEvent.ts";
import type {
  AccountSummary,
  CalendarEventItem,
  CalendarViewMode,
  ContactSuggestionView,
} from "../lib/workspaceTypes.ts";
import { CalendarDayGrid } from "./CalendarDayGrid.tsx";
import { CalendarHeaderBar } from "./CalendarHeaderBar.tsx";
import { CalendarPeriodGrid } from "./CalendarPeriodGrid.tsx";
import { CalendarSidebarPane } from "./CalendarSidebarPane.tsx";
import { EventForm } from "./event/EventForm.tsx";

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
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly allowSend: boolean;
  readonly revision: number;
}

function layoutDay(events: ReadonlyArray<CalendarEventItem>): Array<CalendarEventItem> {
  const timedEvents = events.filter((ev) => !isAllDayLike(ev));
  return [...events.filter(isAllDayLike), ...recomputeVisibleOverlapColumns(timedEvents)];
}

function NewEventForm(props: {
  readonly target: EventFormTarget;
  readonly view: CalendarAgendaViewProps;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly onClose: () => void;
}) {
  const { view } = props;
  return (
    <EventForm
      target={props.target}
      context={{
        accounts: props.accounts,
        contacts: view.contacts,
        visibility: view.visibility,
        allowSend: view.allowSend,
        nowMs: view.nowMs,
        useUtc: view.useUtc,
        revision: view.revision,
      }}
      canWrite={view.canWrite}
      onAllowWriteback={view.onAllowWriteback}
      onSaved={({ accountId, startAt }) => {
        props.onClose();
        rememberCalendar(accountId);
        view.visibility.setAccountsVisible([accountId], true);
        view.onSelectDate(toDateKey(startAt, view.useUtc));
      }}
      onClose={props.onClose}
    />
  );
}

/** Multi-calendar Day/Work Week/Week view (default Week) with per-calendar colors. */
export function CalendarAgendaView(props: CalendarAgendaViewProps) {
  const { nowMs, useUtc, todayDateKey, selectedDateKey, viewMode, events, accounts } = props;
  const { onSelectDate, onChangeViewMode, onOpenEventModal } = props;
  const { visibleCals, hiddenAccountIds, toggleCal, toggleAccountCal, setAccountsVisible } =
    props.visibility;
  const [creating, setCreating] = useState<EventFormTarget>();
  const accountList = accounts ?? [];
  const writableCalendars = accountList.filter(isWritableCalendar);
  const accountsById = new Map(accountList.map((acc) => [acc.id, acc]));

  const filteredEvents = filterVisibleEvents(events, accountList, props.visibility);
  const datesWithEvents = new Set(events.map((ev) => ev.dateKey));
  const dayEvents = layoutDay(filteredEvents.filter((ev) => ev.dateKey === selectedDateKey));

  const startEvent = () =>
    setCreating(startNewEvent({ dateKey: selectedDateKey, nowMs, useUtc, accounts: accountList }));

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
          onNewEvent={writableCalendars.length > 0 ? startEvent : undefined}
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
      {creating !== undefined && (
        <NewEventForm
          target={creating}
          view={props}
          accounts={accountList}
          onClose={() => setCreating(undefined)}
        />
      )}
    </>
  );
}
