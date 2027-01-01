import { type KeyboardEvent, useLayoutEffect, useRef } from "react";

import {
  addDays,
  buildMonthCells,
  type CalendarGridCell,
  formatDateKeyDisplay,
} from "../../modules/calendar/times/calendarDates.ts";

const WEEK_LENGTH = 7;
const MAX_DOTS = 3;
const WEEKDAYS = [
  { id: "mon", letter: "M" },
  { id: "tue", letter: "T" },
  { id: "wed", letter: "W" },
  { id: "thu", letter: "T" },
  { id: "fri", letter: "F" },
  { id: "sat", letter: "S" },
  { id: "sun", letter: "S" },
];

const DAY_STEPS: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -WEEK_LENGTH,
  ArrowDown: WEEK_LENGTH,
};

interface MonthGridProps {
  /** Any date in the month to show. */
  readonly shownDateKey: string;
  /** The day the arrow keys start from. */
  readonly selectedDateKey: string;
  /** The day to mark, when that is not the one the arrow keys are on. */
  readonly chosenDateKey?: string;
  readonly todayDateKey: string;
  /** The first day that can be chosen, when that is not today. */
  readonly earliestDateKey?: string;
  readonly eventCounts: ReadonlyMap<string, number>;
  readonly onSelect: (dateKey: string) => void;
  /** For the arrow keys, when choosing a day also closes the month. */
  readonly onMove?: (dateKey: string) => void;
}

/** The weeks of a month. The last one is left out when it is all of the next month. */
function listShownCells(shownDateKey: string): ReadonlyArray<CalendarGridCell> {
  const cells = buildMonthCells(shownDateKey);
  const lastWeek = cells.slice(-WEEK_LENGTH);
  return lastWeek.every((cell) => cell.out) ? cells.slice(0, -WEEK_LENGTH) : cells;
}

function findDayClass(
  cell: CalendarGridCell,
  day: { readonly isSelected: boolean; readonly isToday: boolean; readonly isOver: boolean },
): string {
  if (day.isSelected) return "bg-accent font-[650] text-accent-fg";
  if (day.isOver) return "text-ink-muted";
  if (day.isToday)
    return "cursor-pointer font-bold text-[color-mix(in_srgb,var(--ev-work-dot)_60%,var(--ink))] hover:bg-ink/7 focus-visible:bg-ink/12 focus-visible:text-ink";
  if (cell.out)
    return "cursor-pointer text-ink-muted hover:bg-ink/7 focus-visible:bg-ink/12 focus-visible:text-ink";
  return "cursor-pointer font-medium text-ink hover:bg-ink/7 focus-visible:bg-ink/12";
}

function EventDots({ count }: { readonly count: number }) {
  return (
    <span aria-hidden="true" className="absolute inset-x-0 bottom-1 flex justify-center gap-0.5">
      {Array.from({ length: Math.min(MAX_DOTS, count) }, (_, index) => (
        <span key={index} className="h-[3.5px] w-[3.5px] rounded-full bg-current opacity-60" />
      ))}
    </span>
  );
}

function describeDay(dateKey: string, eventCount: number): string {
  const name = formatDateKeyDisplay(dateKey);
  if (eventCount === 0) return name;
  return `${name}, ${String(eventCount)} ${eventCount === 1 ? "event" : "events"}`;
}

/** A month to choose a day from today on, with a dot for each event. Arrow keys move the choice. */
export function MonthGrid(props: MonthGridProps) {
  const { selectedDateKey, todayDateKey, eventCounts, onSelect } = props;
  const earliestDateKey = props.earliestDateKey ?? todayDateKey;
  const gridRef = useRef<HTMLDivElement>(null);
  const movedByKey = useRef(false);
  const cells = listShownCells(props.shownDateKey);
  const isSelectedShown =
    selectedDateKey >= earliestDateKey && cells.some((cell) => cell.dateKey === selectedDateKey);
  const firstOpenDateKey = cells.find((cell) => cell.dateKey >= earliestDateKey)?.dateKey;
  const reachableDateKey = isSelectedShown ? selectedDateKey : firstOpenDateKey;

  useLayoutEffect(() => {
    if (!movedByKey.current) return;
    movedByKey.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${selectedDateKey}"]`)?.focus();
  });

  function moveWithArrow(event: KeyboardEvent): void {
    const step = DAY_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = addDays(
      isSelectedShown ? selectedDateKey : (firstOpenDateKey ?? earliestDateKey),
      step,
    );
    if (next < earliestDateKey || next === selectedDateKey) return;
    movedByKey.current = true;
    (props.onMove ?? onSelect)(next);
  }

  return (
    <div
      ref={gridRef}
      role="group"
      aria-label="Day"
      onKeyDown={moveWithArrow}
      className="grid grid-cols-7 text-[13px] tabular-nums"
    >
      {WEEKDAYS.map(({ id, letter }) => (
        <span
          key={id}
          aria-hidden="true"
          className="flex h-6 items-center justify-center text-[11.5px] text-ink-muted"
        >
          {letter}
        </span>
      ))}
      {cells.map((cell) => {
        const eventCount = eventCounts.get(cell.dateKey) ?? 0;
        const isSelected = cell.dateKey === (props.chosenDateKey ?? selectedDateKey);
        const isOver = cell.dateKey < earliestDateKey;
        const isToday = cell.dateKey === todayDateKey;
        return (
          <button
            key={cell.dateKey}
            type="button"
            data-date={cell.dateKey}
            disabled={isOver}
            tabIndex={cell.dateKey === reachableDateKey ? 0 : -1}
            aria-label={describeDay(cell.dateKey, eventCount)}
            aria-pressed={isSelected}
            aria-current={isToday ? "date" : undefined}
            onClick={() => onSelect(cell.dateKey)}
            className={`relative flex h-[34px] items-center justify-center rounded-[9px] ${findDayClass(cell, { isSelected, isToday, isOver })}`}
          >
            {cell.day}
            {!isOver && <EventDots count={eventCount} />}
          </button>
        );
      })}
    </div>
  );
}
