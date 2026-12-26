import { ChevronLeft, ChevronRight } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef } from "react";

import { addDays, addMonths, formatDateKeyDisplay, parseDateKey } from "../../lib/calendarDates.ts";
import { listPickerDays, nextMonday } from "../../lib/event/timePicks.ts";
import { IconButton } from "../ui/icon-button.tsx";

const WEEKDAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"].map((letter, index) => ({
  letter,
  id: `${letter}${String(index)}`,
}));
const ARROW_DAYS: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

function dayClass(state: { isChosen: boolean; isToday: boolean; isOut: boolean }): string {
  if (state.isChosen) return "bg-accent font-[650] text-accent-fg";
  const hover = "hover:bg-soft-strong";
  if (state.isToday) return `font-bold text-[var(--today-accent)] ${hover}`;
  return state.isOut ? `text-ink-muted ${hover}` : `font-medium text-ink ${hover}`;
}

/** A month to pick a day from, with a dot under the days that have something on. */
export function DayPicker(props: {
  readonly chosenKey: string;
  readonly todayKey: string;
  /** Any day of the month that is shown. */
  readonly monthKey: string;
  readonly busyDays: ReadonlySet<string>;
  readonly onChangeMonth: (dateKey: string) => void;
  readonly onPick: (dateKey: string) => void;
}) {
  const { chosenKey, todayKey, monthKey, onChangeMonth, onPick } = props;
  const grid = useRef<HTMLDivElement>(null);
  const { monthName, year } = parseDateKey(monthKey);
  const days = listPickerDays(monthKey);
  const focusable = days.some((day) => day.dateKey === monthKey) ? monthKey : days[0]?.dateKey;

  useEffect(() => {
    const day = grid.current?.querySelector<HTMLElement>(`[data-day="${focusable ?? ""}"]`);
    day?.focus({ preventScroll: true });
  }, [focusable]);

  const moveFocus = (event: KeyboardEvent) => {
    const step = ARROW_DAYS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    onChangeMonth(addDays(monthKey, step));
  };
  const jumps = [
    ["Today", todayKey],
    ["Tomorrow", addDays(todayKey, 1)],
    ["Monday", nextMonday(todayKey)],
  ] as const;

  return (
    <>
      <header className="flex items-center pb-1.5 pl-2">
        <b className="flex-1 text-[15px] font-[650] text-ink">{`${monthName} ${String(year)}`}</b>
        <IconButton label="Month before" onClick={() => onChangeMonth(addMonths(monthKey, -1))}>
          <ChevronLeft size={17} />
        </IconButton>
        <IconButton label="Month after" onClick={() => onChangeMonth(addMonths(monthKey, 1))}>
          <ChevronRight size={17} />
        </IconButton>
      </header>
      <div ref={grid} role="group" onKeyDown={moveFocus} className="grid grid-cols-7">
        {WEEKDAY_LETTERS.map(({ letter, id }) => (
          <span
            key={id}
            className="flex h-[26px] items-center justify-center text-[12px] text-ink-muted"
          >
            {letter}
          </span>
        ))}
        {days.map(({ dateKey, day, out }) => (
          <button
            key={dateKey}
            type="button"
            data-day={dateKey}
            tabIndex={dateKey === focusable ? 0 : -1}
            aria-label={formatDateKeyDisplay(dateKey)}
            aria-pressed={dateKey === chosenKey}
            onClick={() => onPick(dateKey)}
            className={`relative flex h-9 cursor-pointer items-center justify-center rounded-[10px] text-[14px] tabular-nums ${dayClass(
              { isChosen: dateKey === chosenKey, isToday: dateKey === todayKey, isOut: out },
            )}`}
          >
            {day}
            {props.busyDays.has(dateKey) && (
              <span className="absolute bottom-1 h-1 w-1 rounded-full bg-current opacity-60" />
            )}
          </button>
        ))}
      </div>
      <footer className="mt-2 flex gap-1.5 border-t border-hairline pt-2.5">
        {jumps.map(([label, dateKey]) => (
          <button
            key={label}
            type="button"
            onClick={() => onPick(dateKey)}
            className="airdust-press h-8 flex-1 cursor-pointer rounded-[9px] bg-soft text-[13px] font-semibold text-ink hover:bg-soft-strong"
          >
            {label}
          </button>
        ))}
      </footer>
    </>
  );
}
