import { isWritableCalendar } from "../../lib/calendarEventDraft.ts";
import { toEventSpan } from "../../lib/calendarEventTimes.ts";
import { nameCalendars } from "../../lib/calendarNames.ts";
import type { EventForm, EventFormTarget } from "../../lib/event/eventForm.ts";
import { changeForm, moveForm } from "../../lib/event/formState.ts";
import { MINUTE_MS } from "../../lib/event/formTimes.ts";
import { isFree } from "../../lib/event/freeTimes.ts";
import { cleanTitle } from "../../lib/event/titleReading.ts";
import type { EventFormContext, EventFormView } from "../../lib/event/useEventForm.ts";
import { EventAttachedRow } from "./EventAttachedRow.tsx";
import { EventCalendarRow } from "./EventCalendarRow.tsx";
import { EventFormWarnings } from "./EventFormWarnings.tsx";
import { EventInviteField } from "./EventInviteField.tsx";
import { EventNotesField } from "./EventNotesField.tsx";
import { EventPlaceRow } from "./EventPlaceRow.tsx";
import { EventReminderRow } from "./EventReminderRow.tsx";
import { EventWhenRow } from "./EventWhenRow.tsx";

const QUARTER_MS = 15 * MINUTE_MS;

interface FieldsProps {
  readonly target: EventFormTarget;
  readonly view: EventFormView;
  readonly context: EventFormContext;
}

/** Everything about the event besides its title. */
export function EventFormFields(props: FieldsProps) {
  const { target, view, context } = props;
  const { form, state, setState, avoid } = view;
  const { accounts, useUtc } = context;
  const change = (next: Partial<EventForm>) => setState((current) => changeForm(current, next));
  const isNew = target.kind === "new";
  const isOneDate = target.kind === "existing" && target.event.isRecurring;
  const calendars = nameCalendars(accounts).filter((account) =>
    isNew ? isWritableCalendar(account) : account.id === form.accountId,
  );

  return (
    <>
      <EventWhenRow
        times={form.times}
        todayKey={view.todayKey}
        useUtc={useUtc}
        busyDays={view.busyDays}
        canBeAllDay={form.times.isAllDay || target.event?.isAllDay === true}
        isTaken={(startAt) => !isFree({ startAt, endAt: startAt + QUARTER_MS }, avoid)}
        onShowMonth={view.setMonthKey}
        onChange={(times) => setState((current) => moveForm(current, times, useUtc))}
      />
      <EventInviteField view={view} useUtc={useUtc} />
      <EventPlaceRow
        place={form.place}
        places={view.places}
        times={toEventSpan(form.times, useUtc)}
        known={view.known}
        useUtc={useUtc}
        withCall={view.withCall}
        canChangeCall={isNew && view.hasTeams && context.allowSend}
        canRemovePlace={isNew || view.hasTeams || form.place?.kind !== "room"}
        onChangePlace={(place) => change({ place })}
        onChangeCall={(withCall) => change({ withCall })}
      />
      <EventCalendarRow
        calendars={calendars}
        chosenId={view.missingChoice === "calendar" ? "" : form.accountId}
        onChange={isNew ? (accountId) => change({ accountId, isCalendarChosen: true }) : undefined}
      />
      <EventReminderRow
        reminderMinutes={form.reminderMinutes}
        isAllDay={form.times.isAllDay}
        startKey={view.startKey}
        repeats={form.repeats}
        note={isOneDate ? "Changes this one only" : undefined}
        onChangeRepeats={isNew ? (repeats) => change({ repeats }) : undefined}
        onChangeReminder={(reminderMinutes) => change({ reminderMinutes })}
      />
      <EventFormWarnings isNew={isNew} view={view} onChange={change} />
      <EventAttachedRow
        items={form.attached ?? view.setup?.attached ?? []}
        topic={state.read === undefined ? form.title : cleanTitle(form.title, state.read.time)}
        disabled={view.setup === undefined && target.event !== undefined}
        onChange={(attached) => change({ attached })}
      />
      <EventNotesField notes={form.notes} onType={(notes) => change({ notes })} />
    </>
  );
}
