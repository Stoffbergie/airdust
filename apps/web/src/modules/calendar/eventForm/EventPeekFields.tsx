import type { ReactNode } from "react";

import { MINUTE_MS } from "../times/formTimes.ts";
import { isFree } from "../times/freeTimes.ts";
import { TimeVerdictLine } from "../times/TimeVerdictLine.tsx";
import { hideClashName } from "../times/verdict.ts";
import { findEventColor } from "../views/calendarColors.ts";
import { toEventSpan } from "../views/calendarEventTimes.ts";
import { nameCalendars } from "../views/calendarNames.ts";
import { isWritableCalendar } from "./calendarEventDraft.ts";
import { EventCalendarRow } from "./EventCalendarRow.tsx";
import type { EventForm } from "./eventForm.ts";
import { EventFormWarnings } from "./EventFormWarnings.tsx";
import { EventPlaceRow } from "./EventPlaceRow.tsx";
import { EventReminderChoices } from "./EventReminderChoices.tsx";
import { EventWhenRow } from "./EventWhenRow.tsx";
import { changeForm, moveForm } from "./formState.ts";
import type { EventFormContext, EventFormView } from "./useEventForm.ts";

const QUARTER_MS = 15 * MINUTE_MS;

/** What is changed most about an event, small enough to stand beside what it is about. */
export function EventPeekFields(props: {
  readonly view: EventFormView;
  readonly context: EventFormContext;
  readonly isNew: boolean;
  readonly isDisabled?: boolean | undefined;
  readonly children?: ReactNode;
  readonly buttons: ReactNode;
}) {
  const { view, context, isNew, isDisabled = false } = props;
  const { form, setState, verdict } = view;
  const { accounts, useUtc } = context;
  const { hiddenAccountIds } = context.visibility;
  const change = (next: Partial<EventForm>) => setState((current) => changeForm(current, next));
  const { isAllDay } = form.times;
  const shownVerdict = hideClashName(verdict, view.events);
  return (
    <>
      <fieldset disabled={isDisabled} className="flex min-w-0 flex-col gap-2">
        <input
          type="text"
          aria-label="Event title"
          placeholder="What’s happening?"
          autoComplete="off"
          value={form.title}
          onChange={(event) => change({ title: event.target.value })}
          className="mb-1 w-full border-0 bg-transparent p-0 text-[20px] leading-[26px] font-[650] tracking-[-0.018em] text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none"
        />
        <EventWhenRow
          times={form.times}
          todayKey={view.todayKey}
          useUtc={useUtc}
          busyDays={view.busyDays}
          isTaken={(startAt) => !isFree({ startAt, endAt: startAt + QUARTER_MS }, view.avoid)}
          onShowMonth={view.setMonthKey}
          onChange={(times) => setState((current) => moveForm(current, times, useUtc))}
        />
        <EventPlaceRow
          place={form.place}
          places={isNew ? view.places : view.places.filter(({ isRoom }) => !isRoom)}
          times={toEventSpan(form.times, useUtc)}
          known={view.known}
          useUtc={useUtc}
          withCall={view.withCall}
          canChangeCall={false}
          onChangePlace={(place) => change({ place })}
          onChangeCall={() => undefined}
        />
        <EventCalendarRow
          calendars={nameCalendars(accounts).filter((account) =>
            isNew ? isWritableCalendar(account) : account.id === form.accountId,
          )}
          chosenId={view.missingChoice === "calendar" ? "" : form.accountId}
          onChange={
            isNew ? (accountId) => change({ accountId, isCalendarChosen: true }) : undefined
          }
        />
        <EventReminderChoices
          reminderMinutes={form.reminderMinutes}
          isAllDay={isAllDay}
          isDisabled={isDisabled}
          onChange={(reminderMinutes) => change({ reminderMinutes })}
        />
        {props.children}
        <EventFormWarnings isNew={isNew} view={view} onChange={change} />
      </fieldset>
      <footer className="mt-3 flex min-h-[34px] items-center justify-end gap-1.5">
        <div className="mr-auto min-w-0">
          {isNew && shownVerdict !== undefined && (
            <TimeVerdictLine
              verdict={shownVerdict}
              guests={0}
              isAllDay={isAllDay}
              useUtc={useUtc}
              colorOf={(event) => findEventColor(event, { accounts, hiddenAccountIds })}
            />
          )}
        </div>
        {props.buttons}
      </footer>
    </>
  );
}
