import { AlignLeft, CalendarDays, Clock, MapPin } from "lucide-react";
import { useState } from "react";

import { buildEventChange, buildNewEvent } from "../lib/calendarEventDraft.ts";
import {
  type EventSpan,
  moveEventEnd,
  moveEventStart,
  toEditedTimes,
  toEventSpan,
  toEventTimeFields,
} from "../lib/calendarEventTimes.ts";
import type {
  AccountSummary,
  CalendarEventItem,
  CalendarEventMutationInput,
} from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { FieldInput, FieldRow } from "./ui/field-row.tsx";
import { PaneDialog, PaneTitleInput } from "./ui/pane-dialog.tsx";
import { SoftChoices } from "./ui/soft-choices.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

const DATE_LIMITS = { min: "1000-01-01", max: "9999-12-31" };

/** A date or time field. Shows what is being typed, and once that is done the value it stands for. */
function DateOrTimeInput(props: {
  readonly type: "date" | "time";
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const finishTyping = (field: HTMLInputElement) => {
    if (field.validity.valid) setTyped(null);
  };
  return (
    <FieldInput
      fill="soft"
      type={props.type}
      aria-label={props.label}
      required
      {...(props.type === "date" ? DATE_LIMITS : {})}
      value={typed ?? props.value}
      onChange={({ target }) => {
        setTyped(target.value);
        if (target.validity.valid) props.onChange(target.value);
      }}
      onBlur={({ currentTarget }) => finishTyping(currentTarget)}
      onKeyDown={({ key, currentTarget }) => {
        if (key === "Enter") finishTyping(currentTarget);
      }}
      className="w-auto shrink-0"
    />
  );
}

function DateTimeFields(props: {
  readonly label: string;
  readonly dateKey: string;
  readonly time: string;
  readonly isAllDay: boolean;
  readonly onChange: (next: { readonly dateKey: string; readonly time: string }) => void;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <DateOrTimeInput
        type="date"
        label={`${props.label} date`}
        value={props.dateKey}
        onChange={(dateKey) => props.onChange({ dateKey, time: props.time })}
      />
      {!props.isAllDay && (
        <DateOrTimeInput
          type="time"
          label={`${props.label} time`}
          value={props.time}
          onChange={(time) => props.onChange({ dateKey: props.dateKey, time })}
        />
      )}
    </span>
  );
}

function nameCalendar(calendar: AccountSummary): string {
  return calendar.label === "" || calendar.label === calendar.displayName
    ? calendar.displayName
    : `${calendar.displayName} · ${calendar.label}`;
}

function ScheduleFields(props: {
  readonly times: EventSpan;
  readonly useUtc: boolean;
  readonly endsBeforeStart: boolean;
  readonly onChange: (next: EventSpan) => void;
}) {
  const { times, useUtc, onChange } = props;
  const shown = toEventTimeFields(times, useUtc);
  return (
    <FieldRow icon={<Clock size={18} strokeWidth={1.6} />}>
      <DateTimeFields
        label="Starts"
        dateKey={shown.startDateKey}
        time={shown.startTime}
        isAllDay={times.isAllDay}
        onChange={(next) => onChange(moveEventStart(times, next, useUtc))}
      />
      <span className="ml-auto flex h-9 items-center gap-2 text-[14px] text-ink">
        <span aria-hidden="true">All day</span>
        <ToggleSwitch
          size="sm"
          checked={times.isAllDay}
          onChange={(isAllDay) => onChange({ ...times, isAllDay })}
          label="All day"
        />
      </span>
      <span className="inline-flex w-full items-center gap-1.5">
        <span className="pr-1 text-[14px] text-ink-muted">to</span>
        <DateTimeFields
          label="Ends"
          dateKey={shown.endDateKey}
          time={shown.endTime}
          isAllDay={times.isAllDay}
          onChange={(next) => onChange(moveEventEnd(times, next, useUtc))}
        />
      </span>
      {props.endsBeforeStart && (
        <p role="alert" className="w-full text-[13px] text-danger">
          The event ends before it starts.
        </p>
      )}
    </FieldRow>
  );
}

/** What the form is for: an event that exists, or a new one and what it starts from. */
export type EventEditorTarget =
  | { readonly kind: "existing"; readonly event: CalendarEventItem }
  | {
      readonly kind: "new";
      /** One that an older version kept in Airdust alone, so it has yet to get a calendar. */
      readonly event?: CalendarEventItem;
      readonly startAt: number;
      readonly endAt: number;
      readonly isAllDay: boolean;
      readonly accountId: string;
      readonly calendars: ReadonlyArray<AccountSummary>;
    };

function CalendarRow(props: {
  readonly target: EventEditorTarget;
  readonly accountId: string;
  readonly onChange: (accountId: string) => void;
}) {
  const { target } = props;
  return (
    <FieldRow icon={<CalendarDays size={18} strokeWidth={1.6} />}>
      {target.kind === "existing" ? (
        <span className="truncate px-1 text-[14px] text-ink">
          {target.event.calendarLabel || "Calendar"}
        </span>
      ) : (
        <SoftChoices
          label="Calendar"
          value={props.accountId === "" ? null : props.accountId}
          options={target.calendars.map((calendar) => ({
            id: calendar.id,
            name: nameCalendar(calendar),
            dotColor: calendar.color,
          }))}
          onChange={props.onChange}
        />
      )}
    </FieldRow>
  );
}

function PlaceAndNotesFields(props: {
  readonly locationName: string;
  readonly description: string;
  readonly onChangeLocation: (value: string) => void;
  readonly onChangeDescription: (value: string) => void;
}) {
  return (
    <>
      <FieldRow icon={<MapPin size={18} strokeWidth={1.6} />}>
        <FieldInput
          type="text"
          aria-label="Location"
          value={props.locationName}
          onChange={(e) => props.onChangeLocation(e.target.value)}
          placeholder="Add a place"
        />
      </FieldRow>
      <FieldRow icon={<AlignLeft size={18} strokeWidth={1.6} />}>
        <textarea
          rows={3}
          aria-label="Event notes"
          value={props.description}
          onChange={(e) => props.onChangeDescription(e.target.value)}
          placeholder="Add a note"
          className="w-full resize-none border-0 bg-transparent px-1 py-2 text-[14px] leading-5 text-ink -outline-offset-2 placeholder:text-ink-muted"
        />
      </FieldRow>
    </>
  );
}

/**
 * Form for a new or existing event. An existing one sends only the fields that were changed. The
 * form stays as it is while saving, and stays open when that fails.
 */
export function CalendarEventEditor({
  target,
  useUtc,
  onSave,
  onCancel,
  onSaved,
}: {
  readonly target: EventEditorTarget;
  readonly useUtc: boolean;
  readonly onSave: (input: CalendarEventMutationInput) => Promise<boolean>;
  readonly onCancel: () => void;
  readonly onSaved: (saved: CalendarEventMutationInput) => void;
}) {
  const { event } = target;
  const [title, setTitle] = useState(event?.title ?? "");
  const [times, setTimes] = useState(() =>
    toEditedTimes(target.kind === "existing" ? target.event : target, useUtc),
  );
  const [locationName, setLocationName] = useState(event?.locationName ?? "");
  const [description, setDescription] = useState(event?.description ?? "");
  const [chosenId, setAccountId] = useState(target.kind === "new" ? target.accountId : "");
  const isOffered = target.kind === "new" && target.calendars.some(({ id }) => id === chosenId);
  const accountId = isOffered ? chosenId : "";
  const needsCalendar = target.kind === "new" && !isOffered;
  const heading = event === undefined ? "New event" : "Edit event";
  const [saving, setSaving] = useState(false);
  const span = toEventSpan(times, useUtc);
  const endsBeforeStart = span.endAt < span.startAt;

  const save = async () => {
    setSaving(true);
    const draft = { title, times, locationName, description };
    const change =
      target.kind === "new"
        ? { ...buildNewEvent(draft, accountId, useUtc), id: event?.id }
        : buildEventChange(target.event, draft, useUtc);
    try {
      if (await onSave(change)) onSaved(change);
    } finally {
      setSaving(false);
    }
  };

  return (
    <PaneDialog
      label={heading}
      isBusy={saving}
      onClose={onCancel}
      onSubmit={() => void save()}
      title={
        <PaneTitleInput
          type="text"
          aria-label="Event title"
          placeholder="New event"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      }
      footer={
        <>
          <ActionButton tone="ghost" size="lg" onClick={onCancel}>
            Cancel
          </ActionButton>
          <ActionButton
            type="submit"
            size="lg"
            disabled={title.trim().length === 0 || endsBeforeStart || needsCalendar || saving}
          >
            Save
          </ActionButton>
        </>
      }
    >
      {event?.isRecurring === true && (
        <p className="text-[13.5px] text-ink-secondary">
          This event repeats. Your changes apply to this one only.
        </p>
      )}
      <ScheduleFields
        times={times}
        useUtc={useUtc}
        endsBeforeStart={endsBeforeStart}
        onChange={setTimes}
      />
      <CalendarRow target={target} accountId={accountId} onChange={setAccountId} />
      <PlaceAndNotesFields
        locationName={locationName}
        description={description}
        onChangeLocation={setLocationName}
        onChangeDescription={setDescription}
      />
    </PaneDialog>
  );
}
