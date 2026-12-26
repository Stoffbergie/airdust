import { AlignLeft } from "lucide-react";

import { isWritableCalendar } from "../../lib/calendarEventDraft.ts";
import { toEventSpan } from "../../lib/calendarEventTimes.ts";
import type { EventForm, EventFormTarget } from "../../lib/event/eventForm.ts";
import { changeForm, moveForm } from "../../lib/event/formState.ts";
import { MINUTE_MS } from "../../lib/event/formTimes.ts";
import { isFree } from "../../lib/event/freeTimes.ts";
import { cleanTitle } from "../../lib/event/titleReading.ts";
import type { EventFormContext, EventFormView } from "../../lib/event/useEventForm.ts";
import { ClashLine } from "../ui/clash-line.tsx";
import { FieldRow } from "../ui/field-row.tsx";
import { EventAttachedRow } from "./EventAttachedRow.tsx";
import { EventCalendarRow } from "./EventCalendarRow.tsx";
import { EventInviteField } from "./EventInviteField.tsx";
import { EventPlaceRow } from "./EventPlaceRow.tsx";
import { EventReminderRow } from "./EventReminderRow.tsx";
import { EventWhenRow } from "./EventWhenRow.tsx";

const WARN_COLOR = "var(--flag)";
const QUARTER_MS = 15 * MINUTE_MS;

interface FieldsProps {
  readonly target: EventFormTarget;
  readonly view: EventFormView;
  readonly context: EventFormContext;
}

function NotesField(props: { readonly notes: string; readonly onType: (notes: string) => void }) {
  return (
    <FieldRow icon={<AlignLeft size={18} strokeWidth={1.6} />}>
      <textarea
        aria-label="Notes"
        placeholder="Notes or agenda"
        rows={1}
        value={props.notes}
        onChange={(event) => props.onType(event.target.value)}
        className="field-sizing-content max-h-40 min-h-9 w-full resize-none border-0 bg-transparent px-1 py-2 text-[14px] leading-5 text-ink outline-none placeholder:text-ink-muted"
      />
    </FieldRow>
  );
}

function FormWarnings(props: {
  readonly isNew: boolean;
  readonly view: EventFormView;
  readonly onChange: (next: Partial<EventForm>) => void;
}) {
  const { isNew, view, onChange } = props;
  return (
    <>
      {view.isRepeatingMeeting && (
        <div className="ml-[34px] shrink-0">
          <ClashLine
            size="sm"
            color={WARN_COLOR}
            label="Airdust can’t invite people to a repeating event yet"
            wayOut={{ label: "Once", onClick: () => onChange({ repeats: undefined }) }}
          />
        </div>
      )}
      {view.isPastMeeting && (
        <div className="ml-[34px] shrink-0">
          <ClashLine
            size="sm"
            color={WARN_COLOR}
            label="Invitations can’t be sent for a time that has passed"
          />
        </div>
      )}
      {view.needsSend && (
        <div className="ml-[34px] shrink-0">
          <ClashLine size="sm" color={WARN_COLOR} label="Sending is off, so invites can’t go out" />
        </div>
      )}
      {view.setupFailed && (
        <div className="ml-[34px] shrink-0">
          <ClashLine
            size="sm"
            color={WARN_COLOR}
            label={isNew ? "Could not load calendar setup" : "Could not load this event"}
            wayOut={{ label: "Try again", onClick: view.retrySetup }}
          />
        </div>
      )}
    </>
  );
}

/** Everything about the event besides its title. */
export function EventFormFields(props: FieldsProps) {
  const { target, view, context } = props;
  const { form, state, setState, avoid } = view;
  const { accounts, useUtc } = context;
  const change = (next: Partial<EventForm>) => setState((current) => changeForm(current, next));
  const isNew = target.kind === "new";
  const isOneDate = target.kind === "existing" && target.event.isRecurring;
  const calendars = isNew
    ? accounts.filter(isWritableCalendar)
    : accounts.filter(({ id }) => id === form.accountId);

  return (
    <>
      <EventWhenRow
        times={form.times}
        todayKey={view.todayKey}
        useUtc={useUtc}
        busyDays={view.busyDays}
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
        canChangeCall={isNew && view.canInvite && context.allowSend}
        canRemovePlace={isNew || view.canInvite || form.place?.kind !== "room"}
        onChangePlace={(place) => change({ place })}
        onChangeCall={(withCall) => change({ withCall })}
      />
      {view.unbookableRoom !== undefined && (
        <div className="ml-[34px] shrink-0">
          <ClashLine
            size="sm"
            color={WARN_COLOR}
            label="This calendar can’t book"
            name={view.unbookableRoom.name}
            wayOut={{ label: "Remove", onClick: () => change({ place: undefined }) }}
          />
        </div>
      )}
      <EventCalendarRow
        calendars={calendars}
        chosenId={form.accountId}
        onChange={isNew ? (accountId) => change({ accountId }) : undefined}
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
      <FormWarnings isNew={isNew} view={view} onChange={change} />
      <EventAttachedRow
        items={form.attached ?? view.setup?.attached ?? []}
        topic={state.read === undefined ? form.title : cleanTitle(form.title, state.read.time)}
        disabled={view.setup === undefined && target.event !== undefined}
        onChange={(attached) => change({ attached })}
      />
      <NotesField notes={form.notes} onType={(notes) => change({ notes })} />
    </>
  );
}
