import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";

import { addMonths, formatDayName, parseDateKey } from "../../lib/calendarDates.ts";
import { MonthGrid } from "../ui/month-grid.tsx";
import { PickerButton } from "../ui/picker-button.tsx";
import { PopPanel } from "../ui/pop-panel.tsx";

const NO_EVENTS: ReadonlyMap<string, number> = new Map();
const STEP_CLASS =
  "flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[8px] text-ink-secondary hover:bg-ink/7 disabled:cursor-default disabled:opacity-40";

/** A day that is chosen from a month, with its name above it. */
export function DatePicker(props: {
  readonly label: string;
  readonly dateKey: string;
  readonly today: string;
  /** The first day that can be chosen. */
  readonly earliest: string;
  readonly onChange: (dateKey: string) => void;
}) {
  const { label, dateKey, earliest } = props;
  const [isOpen, setIsOpen] = useState(false);
  const [shown, setShown] = useState(dateKey);
  /** The day the arrow keys are on, which is not chosen yet. */
  const [reached, setReached] = useState<string>();
  const { monthName, year } = parseDateKey(shown);
  return (
    <div>
      <span className="block pb-1.5 text-[13.5px] font-semibold">{label}</span>
      <PopPanel
        label={label}
        className="w-[270px] p-3"
        isOpen={isOpen}
        onOpenChange={(next) => {
          setShown(dateKey);
          setReached(undefined);
          setIsOpen(next);
        }}
        trigger={
          <PickerButton
            aria-label={`${label}, ${formatDayName(dateKey, props.today)}`}
            className="w-full justify-between"
          >
            <span className="truncate">{formatDayName(dateKey, props.today)}</span>
            <Calendar size={15} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
          </PickerButton>
        }
      >
        <div className="flex items-center pb-1 pl-2">
          <b className="flex-1 text-[13.5px] font-[650]" aria-live="polite">
            {monthName} {String(year)}
          </b>
          <button
            type="button"
            aria-label="Month before"
            disabled={shown.slice(0, 7) <= earliest.slice(0, 7)}
            onClick={() => setShown(addMonths(shown, -1))}
            className={STEP_CLASS}
          >
            <ChevronLeft size={16} strokeWidth={2} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Month after"
            onClick={() => setShown(addMonths(shown, 1))}
            className={STEP_CLASS}
          >
            <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
        <MonthGrid
          shownDateKey={shown}
          selectedDateKey={reached ?? dateKey}
          chosenDateKey={dateKey}
          todayDateKey={props.today}
          earliestDateKey={earliest}
          eventCounts={NO_EVENTS}
          onMove={(next) => {
            setReached(next);
            setShown(next);
          }}
          onSelect={(next) => {
            props.onChange(next);
            setIsOpen(false);
          }}
        />
      </PopPanel>
    </div>
  );
}
