import { ChevronLeft, ChevronRight } from "lucide-react";

import { MOCK_TODAY_DAY } from "../lib/mockCalendarData.ts";
import { CheckBox } from "./ui/check-box.tsx";

interface CalendarSidebarPaneProps {
  readonly selectedDay: number;
  readonly onSelectDay: (day: number) => void;
  readonly visibleCals: {
    readonly work: boolean;
    readonly personal: boolean;
    readonly teams: boolean;
  };
  readonly onToggleCal: (key: "work" | "personal" | "teams") => void;
}

const MINI_DAYS: ReadonlyArray<{
  readonly key: string;
  readonly day: number;
  readonly out?: boolean;
  readonly hasDot?: boolean;
}> = [
  { key: "p30", day: 30, out: true },
  ...Array.from({ length: 31 }, (_, i) => {
    const day = i + 1;
    return {
      key: `d${String(day)}`,
      day,
      hasDot: day >= 14 && day <= 18,
    };
  }),
  { key: "n1", day: 1, out: true },
  { key: "n2", day: 2, out: true },
  { key: "n3", day: 3, out: true },
];

function miniDayClass(selected: boolean, isToday: boolean, out: boolean): string {
  if (selected) {
    return "bg-accent font-semibold text-accent-fg";
  }
  if (isToday) {
    return "bg-surface-selected font-semibold text-ink";
  }
  if (out) {
    return "text-ink-muted/45";
  }
  return "text-ink hover:bg-surface-hover";
}

const CAL_TOGGLES = [
  { id: "work" as const, label: "Work · Tidewell", dot: "var(--ev-work-dot)" },
  { id: "personal" as const, label: "Personal · iCloud", dot: "var(--ev-personal-dot)" },
  { id: "teams" as const, label: "Teams meetings", dot: "var(--ev-teams-dot)" },
];

function MiniMonthGrid({
  selectedDay,
  onSelectDay,
}: {
  readonly selectedDay: number;
  readonly onSelectDay: (day: number) => void;
}) {
  return (
    <div className="grid grid-cols-7 gap-0.5 text-center tabular-nums">
      {["M", "T", "W", "T", "F", "S", "S"].map((dow, idx) => (
        <span key={`${dow}-${String(idx)}`} className="py-1 text-[11px] font-medium text-ink-muted">
          {dow}
        </span>
      ))}
      {MINI_DAYS.map((cell) => {
        const isOut = cell.out === true;
        const isSelected = !isOut && cell.day === selectedDay;
        const isToday = !isOut && cell.day === MOCK_TODAY_DAY;
        return (
          <button
            key={cell.key}
            type="button"
            disabled={isOut}
            onClick={() => onSelectDay(cell.day)}
            aria-label={`December ${String(cell.day)}, 2026`}
            aria-pressed={isSelected}
            className={`relative flex h-[29px] cursor-pointer items-center justify-center rounded-[7px] text-[12.5px] transition-colors disabled:cursor-default ${miniDayClass(
              isSelected,
              isToday,
              isOut,
            )}`}
          >
            {cell.day}
            {cell.hasDot && !isSelected && (
              <span className="absolute bottom-[3px] h-[3px] w-[3px] rounded-full bg-ink-muted" />
            )}
          </button>
        );
      })}
    </div>
  );
}

export function CalendarSidebarPane({
  selectedDay,
  onSelectDay,
  visibleCals,
  onToggleCal,
}: CalendarSidebarPaneProps) {
  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline pr-3 pl-4">
        <div className="flex items-baseline gap-2">
          <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-ink">December</h1>
          <span className="text-[13px] text-ink-muted tabular-nums">2026</span>
        </div>
        <div className="inline-flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => onSelectDay(Math.max(1, selectedDay - 1))}
            aria-label="Previous day"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-ink-secondary hover:bg-surface-hover"
          >
            <ChevronLeft size={14} strokeWidth={2.1} />
          </button>
          <button
            type="button"
            onClick={() => onSelectDay(Math.min(31, selectedDay + 1))}
            aria-label="Next day"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-ink-secondary hover:bg-surface-hover"
          >
            <ChevronRight size={14} strokeWidth={2.1} />
          </button>
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-5 px-3.5 py-4">
        <MiniMonthGrid selectedDay={selectedDay} onSelectDay={onSelectDay} />

        <div className="border-t border-hairline pt-4">
          <div className="px-2 pb-1.5 text-[11.5px] font-medium text-ink-muted">Calendars</div>
          {CAL_TOGGLES.map((cal) => (
            <div
              key={cal.id}
              className="flex items-center justify-between gap-2.5 rounded-[7px] px-2 py-1.5 text-[13px] text-ink hover:bg-surface-hover"
            >
              <span className="inline-flex items-center gap-2.5">
                <CheckBox
                  checked={visibleCals[cal.id]}
                  onChange={() => onToggleCal(cal.id)}
                  label={cal.label}
                />
                <button
                  type="button"
                  onClick={() => onToggleCal(cal.id)}
                  className="cursor-pointer text-left text-ink"
                >
                  {cal.label}
                </button>
              </span>
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: cal.dot }}
                aria-hidden="true"
              />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
