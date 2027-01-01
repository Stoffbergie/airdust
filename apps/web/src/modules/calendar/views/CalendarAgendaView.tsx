import { Activity } from "react";

import { foldCopies } from "@airdust/shared/calendar/eventCopies";

import type {
  AccountSummary,
  CalendarEventItem,
  CalendarViewMode,
} from "../../../workspace/workspaceTypes.ts";
import { useChangedEvents } from "../event/eventChanges.ts";
import { useEventsAsPicked, useOpenEvent } from "../event/openEvent.ts";
import { isWritableCalendar } from "../eventForm/calendarEventDraft.ts";
import { CalendarNewEventForm, type NewEventContext } from "../eventForm/CalendarNewEventForm.tsx";
import { CalendarDayGrid } from "./CalendarDayGrid.tsx";
import { hasTimeOnDay } from "./calendarGridLayout.ts";
import { CalendarHeaderBar } from "./CalendarHeaderBar.tsx";
import { CalendarPeriodGrid } from "./CalendarPeriodGrid.tsx";
import { CalendarSidebarPane } from "./CalendarSidebarPane.tsx";
import {
  filterVisibleEvents,
  type useCalendarList,
  type useTodoColumn,
} from "./calendarVisibility.ts";
import { TodoPane } from "./TodoPane.tsx";
import type { CalendarTasks } from "./useCalendarTasks.ts";

interface CalendarAgendaViewProps extends NewEventContext {
  readonly todayDateKey: string;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly hasFailed: boolean;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly viewMode: CalendarViewMode;
  readonly tasks: CalendarTasks;
  /** Left out when Reminders is switched off. */
  readonly todo: ReturnType<typeof useTodoColumn> | undefined;
  readonly onOpenAllReminders: () => void;
  readonly list: ReturnType<typeof useCalendarList>;
  readonly onChangeViewMode: (mode: CalendarViewMode) => void;
  readonly onOpenEventModal: (eventId: string) => void;
  readonly onOpenSearch: () => void;
  /** Active creation session id when the new-event form is open. */
  readonly newEventDraftId: number | null;
  readonly onOpenNewEvent: () => void;
}

/** Multi-calendar Day/Work Week/Week view (default Week) with per-calendar colors. */
export function CalendarAgendaView(props: CalendarAgendaViewProps) {
  const { nowMs, useUtc, todayDateKey, selectedDateKey, viewMode, events, accounts } = props;
  const { onSelectDate, onChangeViewMode, onOpenEventModal, newEventDraftId } = props;
  const { visibleCals, hiddenAccountIds, toggleCal, toggleAccountCal, setAccountsVisible } =
    props.visibility;
  const writableCalendars = accounts.filter(isWritableCalendar);
  const accountsById = new Map(accounts.map((acc) => [acc.id, acc]));

  const visibleEvents = filterVisibleEvents(events, accounts, props.visibility);
  const openEventId = useOpenEvent()?.event.id;
  const changedEvents = useChangedEvents(visibleEvents, props);
  const pickedEvents = useEventsAsPicked(changedEvents, props).filter(hasTimeOnDay);
  const shownEvents = foldCopies(pickedEvents, openEventId);
  const datesWithEvents = new Set(events.filter(hasTimeOnDay).map((ev) => ev.dateKey));

  return (
    <>
      <Activity mode={props.list.isOpen ? "visible" : "hidden"}>
        <CalendarSidebarPane
          list={props.list}
          todayDateKey={todayDateKey}
          selectedDateKey={selectedDateKey}
          events={shownEvents}
          accounts={accounts}
          onSelectDate={onSelectDate}
          visibleCals={visibleCals}
          hiddenAccountIds={hiddenAccountIds}
          onToggleCal={toggleCal}
          onToggleAccountCal={toggleAccountCal}
          onSetAccountsVisible={setAccountsVisible}
        />
      </Activity>

      <main
        className={`airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden ${props.list.isOpen ? "" : "col-span-2"}`}
      >
        <CalendarHeaderBar
          list={props.list}
          todo={props.todo}
          viewMode={viewMode}
          selectedDateKey={selectedDateKey}
          todayDateKey={todayDateKey}
          useUtc={useUtc}
          onSelectDate={onSelectDate}
          onChangeViewMode={onChangeViewMode}
          onOpenSearch={props.onOpenSearch}
          onNewEvent={writableCalendars.length > 0 ? props.onOpenNewEvent : undefined}
        />

        <div className="flex min-h-0 flex-1">
          {props.hasFailed && (
            <p className="flex-1 px-6 py-7 text-center text-[13px] text-ink-muted">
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
              events={shownEvents}
              tasks={props.tasks}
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
              events={shownEvents}
              tasks={props.tasks}
              datesWithEvents={datesWithEvents}
              accountsById={accountsById}
              hiddenAccountIds={hiddenAccountIds}
              onOpenEventModal={onOpenEventModal}
            />
          )}
          {props.todo?.isOpen === true && (
            <TodoPane tasks={props.tasks} onOpenAll={props.onOpenAllReminders} />
          )}
        </div>
      </main>
      {newEventDraftId !== null && (
        <CalendarNewEventForm
          key={newEventDraftId}
          draftId={newEventDraftId}
          view={props}
          accounts={accounts}
        />
      )}
    </>
  );
}
