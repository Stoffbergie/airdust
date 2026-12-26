import { type CSSProperties, useRef } from "react";

import { findEventColor, type ShownCalendars } from "../lib/calendarColors.ts";
import { recomputeVisibleOverlapColumns } from "../lib/calendarGridLayout.ts";
import { formatHourOfDay } from "../lib/meetingTimes.ts";
import { type DayRange, REMINDER_MINUTES } from "../lib/reminderDay.ts";
import type { ReminderDayState } from "../lib/useReminderDay.ts";
import type { CalendarEventItem } from "../lib/workspaceTypes.ts";
import { readMinuteAt, ReminderDayBlock } from "./ReminderDayBlock.tsx";

const MIN_HOUR_PX = 48;
const MIN_EVENT_PX = 18;
const LABELS_PX = 62;

function toShare({ from, to }: DayRange, minutes: number): string {
  return `${String((minutes / (to - from)) * 100)}%`;
}

function HourLines({ range }: { readonly range: DayRange }) {
  const first = Math.ceil(range.from / 60);
  const last = Math.floor(range.to / 60);
  const hours = Array.from({ length: last - first + 1 }, (_, index) => first + index);
  return hours.map((hour) => (
    <span
      key={hour}
      style={{ top: toShare(range, hour * 60 - range.from) }}
      className="absolute right-0 left-0 flex -translate-y-1/2 items-center gap-2 text-[11.5px] leading-4 text-ink-muted tabular-nums"
    >
      <span className="w-[50px] shrink-0 text-right">{formatHourOfDay(hour)}</span>
      <span className="h-px flex-1 bg-hairline" />
    </span>
  ));
}

function placeEvent(event: CalendarEventItem, range: DayRange): CSSProperties {
  const columns = event.conflictColumns ?? 1;
  const width = `(100% - ${String(LABELS_PX)}px) / ${String(columns)}`;
  return {
    top: toShare(range, event.startHour * 60 - range.from),
    height: `calc(${toShare(range, event.durationMinutes)} - 2px)`,
    minHeight: MIN_EVENT_PX,
    left: `calc(${String(LABELS_PX)}px + ${width} * ${String(event.conflictColumn ?? 0)})`,
    width: `calc(${width} - ${columns > 1 ? "2px" : "0px"})`,
  };
}

function DayEvent(props: {
  readonly event: CalendarEventItem;
  readonly range: DayRange;
  readonly color: string;
}) {
  const { event, range, color } = props;
  return (
    <div
      style={{
        ...placeEvent(event, range),
        background: `color-mix(in srgb, ${color} 15%, var(--sheet-canvas))`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 44%, var(--sheet-canvas))`,
      }}
      className="pointer-events-none absolute flex items-start gap-1.5 overflow-hidden rounded-[7px] px-[9px] py-[3px] text-[12.5px] leading-4 font-medium text-ink"
    >
      <span
        aria-hidden="true"
        style={{ background: color }}
        className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full"
      />
      <span className="truncate">{event.title}</span>
    </div>
  );
}

/** The hours of a day with its events, the time now and the reminder, which goes where you press. */
export function ReminderDayGrid(props: {
  readonly title: string;
  readonly day: ReminderDayState;
  readonly calendars: ShownCalendars;
}) {
  const { title, day } = props;
  const { range, minute, nowMinute } = day;
  const shouldFocusBlock = useRef(false);
  const placeByKeyboard = () => {
    const free = day.findFree(nowMinute ?? range.from);
    if (free === undefined) return;
    shouldFocusBlock.current = true;
    day.goToMinute(free);
    requestAnimationFrame(() => {
      shouldFocusBlock.current = false;
    });
  };
  return (
    <div className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto pr-4">
      <div
        style={{ minHeight: ((range.to - range.from) / 60) * MIN_HOUR_PX }}
        className="relative my-2 h-[calc(100%-16px)]"
      >
        <HourLines range={range} />
        {!day.isDone && (
          <button
            type="button"
            tabIndex={minute === undefined ? 0 : -1}
            data-handles-arrows={minute === undefined ? "" : undefined}
            aria-label={
              minute === undefined
                ? "Pick a free time on this day"
                : "Move the reminder to this time"
            }
            onBlur={() => {
              shouldFocusBlock.current = false;
            }}
            onClick={({ currentTarget, clientY, detail }) => {
              if (detail === 0) {
                placeByKeyboard();
                return;
              }
              const pressed = readMinuteAt(currentTarget, clientY, range) - REMINDER_MINUTES / 2;
              const free = day.findFree(pressed);
              if (free !== undefined) day.goToMinute(free);
            }}
            onKeyDown={(event) => {
              if (
                minute !== undefined ||
                event.metaKey ||
                event.ctrlKey ||
                event.altKey ||
                event.shiftKey ||
                (event.key !== "ArrowDown" && event.key !== "ArrowUp")
              ) {
                return;
              }
              event.preventDefault();
              placeByKeyboard();
            }}
            className="absolute inset-0 cursor-default focus-visible:rounded-[8px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          />
        )}
        {recomputeVisibleOverlapColumns(day.events).map((event) => (
          <DayEvent
            key={event.id}
            event={event}
            range={range}
            color={findEventColor(event, props.calendars)}
          />
        ))}
        {nowMinute !== undefined && (
          <span
            aria-hidden="true"
            style={{ top: toShare(range, nowMinute - range.from) }}
            className="pointer-events-none absolute right-0 left-[58px] z-[1] h-[1.5px] bg-[var(--now-line)] before:absolute before:-top-[3px] before:-left-[3px] before:h-[7px] before:w-[7px] before:rounded-full before:bg-[var(--now-line)]"
          />
        )}
        {minute !== undefined && (
          <ReminderDayBlock
            key={day.dateKey}
            title={title}
            minute={minute}
            day={day}
            shouldFocusRef={shouldFocusBlock}
          />
        )}
      </div>
    </div>
  );
}
