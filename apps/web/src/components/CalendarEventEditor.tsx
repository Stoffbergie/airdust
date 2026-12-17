import { useState } from "react";

import type {
  CalendarEventItem,
  CalendarEventMutationInput,
  CalendarTone,
} from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { CustomSelect, type CustomSelectOption } from "./ui/custom-select.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";

const DURATION_OPTIONS: ReadonlyArray<CustomSelectOption> = [
  { value: "15", label: "15 min" },
  { value: "30", label: "30 min" },
  { value: "45", label: "45 min" },
  { value: "60", label: "60 min" },
  { value: "90", label: "90 min" },
  { value: "120", label: "2 hours" },
];

function ScheduleFieldsGrid(props: {
  readonly calendarLabel: string;
  readonly dayOfMonth: number;
  readonly startHour: number;
  readonly durationMinutes: number;
  readonly locationName: string;
  readonly onDayOfMonth: (v: number) => void;
  readonly onStartHour: (v: number) => void;
  readonly onDurationMinutes: (v: number) => void;
  readonly onLocationName: (v: string) => void;
}) {
  return (
    <>
      <div className="grid grid-cols-3 gap-2 text-[12.5px]">
        <div className="flex flex-col gap-1 text-ink-muted">
          <span>Calendar</span>
          <div className="truncate rounded-[7px] border border-hairline bg-surface-subtle px-2.5 py-1.5 text-ink">
            {props.calendarLabel}
          </div>
        </div>
        <label className="flex flex-col gap-1 text-ink-muted">
          Day of month
          <input
            type="number"
            min={1}
            max={31}
            value={props.dayOfMonth}
            onChange={(e) => {
              const parsed = e.target.valueAsNumber;
              if (!Number.isNaN(parsed)) props.onDayOfMonth(parsed);
            }}
            className="rounded-[7px] border border-hairline-strong bg-surface-subtle px-2 py-1.5 text-ink tabular-nums"
          />
        </label>
        <label className="flex flex-col gap-1 text-ink-muted">
          Start hour
          <input
            type="number"
            min={0}
            max={23}
            step={0.5}
            value={props.startHour}
            onChange={(e) => {
              const parsed = e.target.valueAsNumber;
              if (!Number.isNaN(parsed)) props.onStartHour(parsed);
            }}
            className="rounded-[7px] border border-hairline-strong bg-surface-subtle px-2 py-1.5 text-ink tabular-nums"
          />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2 text-[12.5px]">
        <div className="flex flex-col gap-1 text-ink-muted">
          <span>Duration</span>
          <CustomSelect
            ariaLabel="Event duration"
            value={String(props.durationMinutes)}
            options={DURATION_OPTIONS}
            onChange={(val) => props.onDurationMinutes(Number(val))}
          />
        </div>
        <label className="flex flex-col gap-1 text-ink-muted">
          Location
          <input
            type="text"
            value={props.locationName}
            onChange={(e) => props.onLocationName(e.target.value)}
            placeholder="Room or link..."
            className="rounded-[7px] border border-hairline-strong bg-surface-subtle px-2 py-1.5 text-ink"
          />
        </label>
      </div>
    </>
  );
}

/** Event edit form modal using custom selectors and real calendar label. */
export function CalendarEventEditor({
  event,
  onSave,
  onClose,
}: {
  readonly event: CalendarEventItem;
  readonly onSave: (input: CalendarEventMutationInput) => void;
  readonly onClose: () => void;
}) {
  const [title, setTitle] = useState(event.title);
  const calendarId: CalendarTone = event.calendarId;
  const [dayOfMonth, setDayOfMonth] = useState(event.dayOfMonth);
  const [startHour, setStartHour] = useState(event.startHour);
  const [durationMinutes, setDurationMinutes] = useState(event.durationMinutes);
  const [locationName, setLocationName] = useState(event.locationName ?? "");
  const [description, setDescription] = useState(event.description ?? "");

  return (
    <OverlayShell onClose={onClose} title="Edit event" widthClass="w-[440px]">
      <div className="space-y-3 p-5">
        <h2 className="text-[16px] font-semibold text-ink">Edit event</h2>
        <input
          type="text"
          aria-label="Event title"
          placeholder="Event title..."
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full rounded-[8px] border border-hairline-strong bg-surface-subtle px-3 py-2 text-[14px] font-medium text-ink outline-none"
        />
        <ScheduleFieldsGrid
          calendarLabel={event.calendarLabel || "Calendar"}
          dayOfMonth={dayOfMonth}
          startHour={startHour}
          durationMinutes={durationMinutes}
          locationName={locationName}
          onDayOfMonth={setDayOfMonth}
          onStartHour={setStartHour}
          onDurationMinutes={setDurationMinutes}
          onLocationName={setLocationName}
        />
        <textarea
          rows={3}
          aria-label="Event notes"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Notes or agenda..."
          className="w-full resize-none rounded-[8px] border border-hairline-strong bg-surface-subtle p-2.5 text-[13px] text-ink outline-none"
        />
      </div>
      <footer className="flex items-center justify-end gap-2 border-t border-hairline bg-surface-subtle px-5 py-3">
        <ActionButton tone="secondary" size="sm" onClick={onClose}>
          Cancel
        </ActionButton>
        <ActionButton
          tone="primary"
          size="sm"
          disabled={title.trim().length === 0}
          onClick={() => {
            const basePrefix = event.dateKey.slice(0, 7);
            const nextDateKey = `${basePrefix}-${String(dayOfMonth).padStart(2, "0")}`;
            onSave({
              id: event.id,
              title: title.trim(),
              calendarId,
              dayOfMonth,
              dateKey: nextDateKey,
              startHour,
              durationMinutes,
              locationName: locationName.trim() || undefined,
              description: description.trim() || undefined,
            });
            onClose();
          }}
        >
          Save
        </ActionButton>
      </footer>
    </OverlayShell>
  );
}
