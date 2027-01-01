import { type ReactNode, useState } from "react";

import { PickerButton } from "../../../ui/controls/picker-button.tsx";
import { ToggleSwitch } from "../../../ui/controls/toggle-switch.tsx";
import { FieldRow } from "../../../ui/field-row.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { PopPanel } from "../../../ui/popups/pop-panel.tsx";
import { toDateKey } from "../times/calendarDates.ts";
import { DayPicker } from "../times/DayPicker.tsx";
import {
  atMinute,
  formatMinute,
  MINUTE_MS,
  moveStartTo,
  moveToDay,
  nameDay,
  toMinute,
} from "../times/formTimes.ts";
import { TimePicker } from "../times/TimePicker.tsx";
import { listEndPicks, START_PICKS } from "../times/timePicks.ts";
import { type EventSpan, moveEventEnd } from "../views/calendarEventTimes.ts";

const DAY_MINUTES = 24 * 60;

interface WhenProps {
  readonly times: EventSpan;
  readonly todayKey: string;
  readonly useUtc: boolean;
  readonly busyDays: ReadonlySet<string>;
  /** Whether someone has something on in the quarter that starts there. */
  readonly isTaken: (startAt: number) => boolean;
  /** Left out where the event stays all day, or not. */
  readonly canBeAllDay?: boolean | undefined;
  readonly onShowMonth: (dateKey: string) => void;
  /** Another day or start, which is also where good times are looked for. */
  readonly onChange: (times: EventSpan) => void;
  /** Goes under the times, like the ones that are free. */
  readonly children?: ReactNode;
}

function DayButton(props: {
  readonly label: string;
  readonly dateKey: string;
  readonly view: WhenProps;
  readonly onPick: (dateKey: string) => void;
}) {
  const { dateKey, view } = props;
  const [isOpen, setIsOpen] = useState(false);
  const [monthKey, setMonthKey] = useState(dateKey);
  const showMonth = (next: string) => {
    setMonthKey(next);
    view.onShowMonth(next);
  };
  return (
    <PopPanel
      label={props.label}
      className="w-[292px] p-3"
      isOpen={isOpen}
      onOpenChange={(next) => {
        setIsOpen(next);
        if (next) showMonth(dateKey);
      }}
      trigger={
        <PickerButton aria-label={`${props.label}, ${nameDay(dateKey, view.todayKey, "long")}`}>
          {nameDay(dateKey, view.todayKey, "short")}
        </PickerButton>
      }
    >
      <DayPicker
        chosenKey={dateKey}
        todayKey={view.todayKey}
        monthKey={monthKey}
        busyDays={view.busyDays}
        onChangeMonth={showMonth}
        onPick={(picked) => {
          setIsOpen(false);
          props.onPick(picked);
        }}
      />
    </PopPanel>
  );
}

function StartButton({ view, dayKey }: { readonly view: WhenProps; readonly dayKey: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const { times, useUtc } = view;
  const minute = toMinute(times.startAt, dayKey, useUtc);
  return (
    <PopPanel
      label="Starts"
      className="w-[176px] p-1.5"
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      trigger={
        <PickerButton aria-label={`Starts, ${formatMinute(minute)}`}>
          {formatMinute(minute)}
        </PickerButton>
      }
    >
      <TimePicker
        minute={minute}
        picks={START_PICKS}
        isTaken={(start) => view.isTaken(atMinute(dayKey, start, useUtc))}
        onPick={(start) => {
          setIsOpen(false);
          if (start === minute) return;
          view.onChange(moveStartTo(times, atMinute(dayKey, start, useUtc)));
        }}
      />
    </PopPanel>
  );
}

/** The end, counted from midnight of the start day, or of its own day when it is on a later one. */
function EndButton({ view, dayKey }: { readonly view: WhenProps; readonly dayKey: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const { times, useUtc } = view;
  const minute = toMinute(times.endAt, dayKey, useUtc);
  const startMinute = toMinute(times.startAt, dayKey, useUtc);
  const isSameDay = startMinute >= 0;
  const sameDayWrap = times.endAt === times.startAt ? startMinute - 1 : startMinute;
  const wrapAt = isSameDay ? sameDayWrap : undefined;
  return (
    <PopPanel
      label="Ends"
      className="w-[176px] p-1.5"
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      trigger={
        <PickerButton aria-label={`Ends, ${formatMinute(minute)}`}>
          {formatMinute(minute)}
        </PickerButton>
      }
    >
      <TimePicker
        minute={minute}
        picks={isSameDay ? listEndPicks(startMinute) : START_PICKS}
        wrapAt={wrapAt}
        onPick={(end) => {
          setIsOpen(false);
          if (end === minute) return;
          const isNextDay = wrapAt !== undefined && end <= wrapAt;
          const endAt = atMinute(dayKey, end + (isNextDay ? DAY_MINUTES : 0), useUtc);
          view.onChange({ ...times, endAt });
        }}
      />
    </PopPanel>
  );
}

/** The day and the times of an event. The last day shows once the event takes more than one. */
export function EventWhenRow(props: WhenProps) {
  const { times, useUtc, onChange } = props;
  const startKey = toDateKey(times.startAt, useUtc);
  const allDayLastKey = toDateKey(Math.max(times.startAt, times.endAt - 1), useUtc);
  const runsIntoNight =
    times.endAt - times.startAt <= 12 * 60 * MINUTE_MS &&
    toMinute(times.endAt, startKey, useUtc) - DAY_MINUTES < 12 * 60;
  const hasLastDay = times.isAllDay || (allDayLastKey !== startKey && !runsIntoNight);
  const lastKey = times.isAllDay ? allDayLastKey : toDateKey(times.endAt, useUtc);
  const endTime = formatMinute(toMinute(times.endAt, lastKey, useUtc));

  return (
    <FieldRow icon={<Icon name="clock" size="large" />}>
      <DayButton
        label="Day"
        dateKey={startKey}
        view={props}
        onPick={(dateKey) => onChange(moveToDay(times, dateKey, useUtc))}
      />
      {!times.isAllDay && <StartButton view={props} dayKey={startKey} />}
      <span className="text-[14px] text-ink-muted">to</span>
      {hasLastDay && (
        <DayButton
          label="Last day"
          dateKey={lastKey}
          view={props}
          onPick={(dateKey) => {
            const moved = moveEventEnd(times, { dateKey, time: endTime }, useUtc);
            if (dateKey >= startKey && moved.endAt > times.startAt) onChange(moved);
          }}
        />
      )}
      {!times.isAllDay && <EndButton view={props} dayKey={hasLastDay ? lastKey : startKey} />}
      {props.canBeAllDay === true && (
        <span className="ml-auto flex h-9 items-center gap-2 text-[13.5px] text-ink-secondary">
          <span aria-hidden="true">All day</span>
          <ToggleSwitch
            size="sm"
            label="All day"
            checked={times.isAllDay}
            onChange={(isAllDay) => onChange({ ...times, isAllDay })}
          />
        </span>
      )}
      {props.canBeAllDay !== true && times.isAllDay && (
        <span className="ml-auto flex h-9 items-center text-[13.5px] text-ink-secondary">
          All day
        </span>
      )}
      {props.children}
    </FieldRow>
  );
}
