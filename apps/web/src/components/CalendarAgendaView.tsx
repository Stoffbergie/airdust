import { Activity, useState } from "react";

import { isAllDayLike } from "@airdust/shared/calendarLayout";
import { foldCopies } from "@airdust/shared/eventCopies";

import { toDateKey } from "../lib/calendarDates.ts";
import { isWritableCalendar } from "../lib/calendarEventDraft.ts";
import { recomputeVisibleOverlapColumns } from "../lib/calendarGridLayout.ts";
import {
  filterVisibleEvents,
  type useCalendarList,
  type useCalendarVisibility,
} from "../lib/calendarVisibility.ts";
import { useChangedEvents } from "../lib/event/eventChanges.ts";
import { rememberCalendar, startNewEvent } from "../lib/event/newEvent.ts";
import { useEventsAsPicked, useOpenEvent } from "../lib/event/openEvent.ts";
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
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly viewMode: CalendarViewMode;
  readonly visibility: ReturnType<typeof useCalendarVisibility>;
  readonly list: ReturnType<typeof useCalendarList>;
  readonly onSelectDate: (dateKey: string) => void;
  readonly onChangeViewMode: (mode: CalendarViewMode) => void;
  readonly onOpenEventModal: (eventId: string) => void;
  readonly onOpenSearch: () => void;
  /** Active creation session id when the new-event form is open. */
  readonly newEventDraftId: number | null;
  readonly onOpenNewEvent: () => void;
  readonly onCloseNewEvent: (draftId: number) => boolean;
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
  readonly draftId: number;
  readonly view: CalendarAgendaViewProps;
  readonly accounts: ReadonlyArray<AccountSummary>;
}) {
  const { draftId, view, accounts } = props;
  const [target] = useState(() =>
    startNewEvent({
      dateKey: view.selectedDateKey,
      nowMs: view.nowMs,
      useUtc: view.useUtc,
      accounts,
    }),
  );
  return (
    <EventForm
      target={target}
      context={{
        accounts,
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
        rememberCalendar(accountId);
        if (!view.onCloseNewEvent(draftId)) return;
        view.visibility.setAccountsVisible([accountId], true);
        view.onSelectDate(toDateKey(startAt, view.useUtc));
      }}
      onClose={() => {
        view.onCloseNewEvent(draftId);
      }}
    />
  );
}

/** Multi-calendar Day/Work Week/Week view (default Week) with per-calendar colors. */
export function CalendarAgendaView(props: CalendarAgendaViewProps) {
  const { nowMs, useUtc, todayDateKey, selectedDateKey, viewMode, events, accounts } = props;
  const { onSelectDate, onChangeViewMode, onOpenEventModal, newEventDraftId } = props;
  const { visibleCals, hiddenAccountIds, toggleCal, toggleAccountCal, setAccountsVisible } =
    props.visibility;
  const accountList = accounts ?? [];
  const writableCalendars = accountList.filter(isWritableCalendar);
  const accountsById = new Map(accountList.map((acc) => [acc.id, acc]));

  const visibleEvents = filterVisibleEvents(events, accounts, props.visibility);
  const openEventId = useOpenEvent()?.event.id;
  const changedEvents = useChangedEvents(visibleEvents, props);
  const shownEvents = foldCopies(useEventsAsPicked(changedEvents, props), openEventId);
  const datesWithEvents = new Set(events.map((ev) => ev.dateKey));
  const dayEvents = layoutDay(shownEvents.filter((ev) => ev.dateKey === selectedDateKey));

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
          viewMode={viewMode}
          selectedDateKey={selectedDateKey}
          todayDateKey={todayDateKey}
          onSelectDate={onSelectDate}
          onChangeViewMode={onChangeViewMode}
          onOpenSearch={props.onOpenSearch}
          onNewEvent={writableCalendars.length > 0 ? props.onOpenNewEvent : undefined}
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
            events={shownEvents}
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
      {newEventDraftId !== null && (
        <NewEventForm
          key={newEventDraftId}
          draftId={newEventDraftId}
          view={props}
          accounts={accountList}
        />
      )}
    </>
  );
}
