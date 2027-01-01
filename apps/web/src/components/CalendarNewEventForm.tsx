import { useState } from "react";

import { toDateKey } from "../lib/calendarDates.ts";
import type { useCalendarVisibility } from "../lib/calendarVisibility.ts";
import { rememberCalendar, startNewEvent } from "../lib/event/newEvent.ts";
import type { AccountSummary, ContactSuggestionView } from "../lib/workspaceTypes.ts";
import { EventForm } from "./event/EventForm.tsx";

/** What the calendar gives the form of a new event. */
export interface NewEventContext {
  readonly nowMs: number;
  readonly useUtc: boolean;
  readonly selectedDateKey: string;
  readonly visibility: ReturnType<typeof useCalendarVisibility>;
  readonly onSelectDate: (dateKey: string) => void;
  readonly onCloseNewEvent: (draftId: number) => boolean;
  readonly canWrite: boolean;
  readonly onAllowWriteback: () => Promise<boolean>;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly allowSend: boolean;
  readonly revision: number;
}

/** The form for a new event on the day that is shown. */
export function CalendarNewEventForm(props: {
  readonly draftId: number;
  readonly view: NewEventContext;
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
