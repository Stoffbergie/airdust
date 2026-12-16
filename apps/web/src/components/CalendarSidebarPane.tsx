import { ChevronLeft, ChevronRight } from "lucide-react";

import { CheckBox } from "./ui/check-box.tsx";

interface CalendarSidebarPaneProps {
  readonly visibleCals: {
    readonly work: boolean;
    readonly personal: boolean;
    readonly teams: boolean;
  };
  readonly onToggleCal: (key: "work" | "personal" | "teams") => void;
}

const MINI_DAYS: ReadonlyArray<{
  readonly key: string;
  readonly label: string;
  readonly out?: boolean;
  readonly today?: boolean;
  readonly hasDot?: boolean;
}> = [
  { key: "p30", label: "30", out: true },
  ...Array.from({ length: 31 }, (_, i) => {
    const day = i + 1;
    return {
      key: `d${String(day)}`,
      label: String(day),
      today: day === 15,
      hasDot: day === 16 || day === 17,
    };
  }),
  { key: "n1", label: "1", out: true },
  { key: "n2", label: "2", out: true },
  { key: "n3", label: "3", out: true },
];

function miniDayClass(day: (typeof MINI_DAYS)[number]): string {
  if (day.today) {
    return "bg-accent font-semibold text-white";
  }
  if (day.out) {
    return "text-ink-muted/45";
  }
  return "text-ink";
}

const CAL_TOGGLES = [
  { id: "work" as const, label: "Work · Tidewell" },
  { id: "personal" as const, label: "Personal · iCloud" },
  { id: "teams" as const, label: "Teams meetings" },
];

export function CalendarSidebarPane({ visibleCals, onToggleCal }: CalendarSidebarPaneProps) {
  return (
    <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden rounded-[14px]">
      <header className="flex h-[54px] shrink-0 items-center justify-between pr-3 pl-[18px]">
        <div className="flex items-baseline gap-2">
          <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-ink">December</h1>
          <span className="text-[13px] text-ink-muted tabular-nums">2026</span>
        </div>
        <div className="inline-flex items-center gap-0.5">
          <button
            type="button"
            aria-label="Previous month"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-ink-secondary hover:bg-surface-hover"
          >
            <ChevronLeft size={14} strokeWidth={2.2} />
          </button>
          <button
            type="button"
            aria-label="Next month"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[6px] text-ink-secondary hover:bg-surface-hover"
          >
            <ChevronRight size={14} strokeWidth={2.2} />
          </button>
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-5 px-3.5 pb-4">
        <div className="grid grid-cols-7 gap-0.5 text-center tabular-nums">
          {["M", "T", "W", "T", "F", "S", "S"].map((dow, idx) => (
            <span
              key={`${dow}-${String(idx)}`}
              className="py-1 text-[11px] font-medium text-ink-muted"
            >
              {dow}
            </span>
          ))}
          {MINI_DAYS.map((day) => (
            <span
              key={day.key}
              className={`relative flex h-[29px] items-center justify-center rounded-[7px] text-[12.5px] ${miniDayClass(day)}`}
            >
              {day.label}
              {day.hasDot && (
                <span className="absolute bottom-[3px] h-[3px] w-[3px] rounded-full bg-accent" />
              )}
            </span>
          ))}
        </div>

        <div className="border-t border-hairline pt-4">
          <div className="px-2 pb-1.5 text-[11.5px] font-medium text-ink-muted">Calendars</div>
          {CAL_TOGGLES.map((cal) => (
            <label
              key={cal.id}
              className="flex cursor-pointer items-center gap-2.5 rounded-[7px] px-2 py-1.5 text-[13px] text-ink hover:bg-surface-hover"
            >
              <CheckBox
                checked={visibleCals[cal.id]}
                onChange={() => onToggleCal(cal.id)}
                label={cal.label}
              />
              <span>{cal.label}</span>
            </label>
          ))}
        </div>
      </div>
    </section>
  );
}
