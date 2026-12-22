import { useState } from "react";

import {
  type EventSpan,
  moveEventEnd,
  moveEventStart,
  toEditedTimes,
  toEventSpan,
  toEventTimeFields,
} from "../lib/calendarEventTimes.ts";
import type { CalendarEventItem, CalendarEventMutationInput } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";

const FIELD_CLASS =
  "min-w-0 rounded-[7px] border border-hairline-strong bg-surface-subtle px-2 py-1.5 text-[12.5px] text-ink tabular-nums";

const DATE_LIMITS = { min: "1000-01-01", max: "9999-12-31" };

/** A date or time field. Shows what is being typed, and once that is done the value it stands for. */
function DateOrTimeInput(props: {
  readonly type: "date" | "time";
  readonly label: string;
  readonly value: string;
  readonly widthClass: string;
  readonly onChange: (value: string) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const finishTyping = (field: HTMLInputElement) => {
    if (field.validity.valid) setTyped(null);
  };
  return (
    <input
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
      className={`${FIELD_CLASS} ${props.widthClass}`}
    />
  );
}

function DateTimeRow(props: {
  readonly label: string;
  readonly dateKey: string;
  readonly time: string;
  readonly isAllDay: boolean;
  readonly onChange: (next: { readonly dateKey: string; readonly time: string }) => void;
}) {
  return (
    <div className="flex items-center gap-2 text-[12.5px] text-ink-muted">
      <span className="w-[52px] shrink-0">{props.label}</span>
      <DateOrTimeInput
        type="date"
        label={`${props.label} date`}
        value={props.dateKey}
        widthClass="flex-1"
        onChange={(dateKey) => props.onChange({ dateKey, time: props.time })}
      />
      {!props.isAllDay && (
        <DateOrTimeInput
          type="time"
          label={`${props.label} time`}
          value={props.time}
          widthClass="w-[116px]"
          onChange={(time) => props.onChange({ dateKey: props.dateKey, time })}
        />
      )}
    </div>
  );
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
    <div className="space-y-2">
      <DateTimeRow
        label="Starts"
        dateKey={shown.startDateKey}
        time={shown.startTime}
        isAllDay={times.isAllDay}
        onChange={(next) => onChange(moveEventStart(times, next, useUtc))}
      />
      <DateTimeRow
        label="Ends"
        dateKey={shown.endDateKey}
        time={shown.endTime}
        isAllDay={times.isAllDay}
        onChange={(next) => onChange(moveEventEnd(times, next, useUtc))}
      />
      <div className="flex items-center gap-2 pl-[60px] text-[12.5px] text-ink">
        <CheckBox
          checked={times.isAllDay}
          onChange={() => onChange({ ...times, isAllDay: !times.isAllDay })}
          label="All day"
        />
        <span aria-hidden="true">All day</span>
      </div>
      {props.endsBeforeStart && (
        <p role="alert" className="pl-[60px] text-[12px] text-danger">
          The event ends before it starts.
        </p>
      )}
    </div>
  );
}

function buildEventChange(
  event: CalendarEventItem,
  draft: {
    readonly title: string;
    readonly locationName: string;
    readonly description: string;
    readonly times: EventSpan;
  },
  useUtc: boolean,
): CalendarEventMutationInput {
  const original = toEditedTimes(event, useUtc);
  const timesChanged = JSON.stringify(original) !== JSON.stringify(draft.times);
  const title = draft.title.trim();
  return {
    id: event.id,
    ...(title !== event.title ? { title } : {}),
    ...(draft.locationName !== (event.locationName ?? "")
      ? { locationName: draft.locationName.trim() }
      : {}),
    ...(draft.description !== event.description ? { description: draft.description } : {}),
    ...(timesChanged ? toEventSpan(draft.times, useUtc) : {}),
  };
}

function PlaceAndNotesFields(props: {
  readonly locationName: string;
  readonly description: string;
  readonly onChangeLocation: (value: string) => void;
  readonly onChangeDescription: (value: string) => void;
}) {
  return (
    <>
      <label className="flex items-center gap-2 text-[12.5px] text-ink-muted">
        <span className="w-[52px] shrink-0">Location</span>
        <input
          type="text"
          value={props.locationName}
          onChange={(e) => props.onChangeLocation(e.target.value)}
          placeholder="Room or link..."
          className={`${FIELD_CLASS} flex-1`}
        />
      </label>
      <textarea
        rows={3}
        aria-label="Event notes"
        value={props.description}
        onChange={(e) => props.onChangeDescription(e.target.value)}
        placeholder="Notes or agenda..."
        className="w-full resize-none rounded-[8px] border border-hairline-strong bg-surface-subtle p-2.5 text-[13px] text-ink outline-none"
      />
    </>
  );
}

/**
 * Event edit form. Sends only the fields that were changed. The form stays as it is while saving,
 * and stays open when that fails.
 */
export function CalendarEventEditor({
  event,
  useUtc,
  onSave,
  onCancel,
  onSaved,
}: {
  readonly event: CalendarEventItem;
  readonly useUtc: boolean;
  readonly onSave: (input: CalendarEventMutationInput) => Promise<boolean>;
  readonly onCancel: () => void;
  readonly onSaved: () => void;
}) {
  const [title, setTitle] = useState(event.title);
  const [times, setTimes] = useState(() => toEditedTimes(event, useUtc));
  const [locationName, setLocationName] = useState(event.locationName ?? "");
  const [description, setDescription] = useState(event.description);
  const [saving, setSaving] = useState(false);
  const span = toEventSpan(times, useUtc);
  const endsBeforeStart = span.endAt < span.startAt;

  const save = async () => {
    setSaving(true);
    const change = buildEventChange(event, { title, times, locationName, description }, useUtc);
    try {
      if (await onSave(change)) onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <OverlayShell
      onClose={saving ? () => undefined : onCancel}
      title="Edit event"
      widthClass="w-[440px]"
    >
      <form
        className="contents"
        onSubmit={(submitEvent) => {
          submitEvent.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={saving} className="min-w-0 space-y-3 overflow-y-auto p-5">
          <h2 className="text-[16px] font-semibold text-ink">Edit event</h2>
          <input
            type="text"
            aria-label="Event title"
            placeholder="Event title..."
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-[8px] border border-hairline-strong bg-surface-subtle px-3 py-2 text-[14px] font-medium text-ink outline-none"
          />
          {event.isRecurring && (
            <p className="text-[12.5px] text-ink-secondary">
              This event repeats. Your changes apply to this one only.
            </p>
          )}
          <ScheduleFields
            times={times}
            useUtc={useUtc}
            endsBeforeStart={endsBeforeStart}
            onChange={setTimes}
          />
          <div className="flex items-center gap-2 text-[12.5px] text-ink-muted">
            <span className="w-[52px] shrink-0">Calendar</span>
            <span className="truncate text-ink">{event.calendarLabel || "Calendar"}</span>
          </div>
          <PlaceAndNotesFields
            locationName={locationName}
            description={description}
            onChangeLocation={setLocationName}
            onChangeDescription={setDescription}
          />
        </fieldset>
        <footer className="flex items-center justify-end gap-2 border-t border-hairline bg-surface-subtle px-5 py-3">
          <ActionButton tone="secondary" size="sm" disabled={saving} onClick={onCancel}>
            Cancel
          </ActionButton>
          <ActionButton
            type="submit"
            tone="primary"
            size="sm"
            disabled={title.trim().length === 0 || endsBeforeStart || saving}
          >
            Save
          </ActionButton>
        </footer>
      </form>
    </OverlayShell>
  );
}
