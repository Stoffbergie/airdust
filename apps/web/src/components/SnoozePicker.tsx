import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";

import { addMonths, formatDayInSentence, parseDateKey } from "../lib/calendarDates.ts";
import { countEventsPerDate } from "../lib/dayBlocks.ts";
import { type DayTime, findNextHalfHour, formatMinutes, isPast } from "../lib/dayTime.ts";
import { describeMoment, readSnoozeDay, type SnoozeSurroundings } from "../lib/snoozeDay.ts";
import { readTypedClock, readTypedMoment } from "../lib/typedTime.ts";
import { useMonthEvents } from "../lib/useSnoozeData.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { ClashLine } from "./ui/clash-line.tsx";
import { DayTimeBar } from "./ui/day-time-bar.tsx";
import { MonthGrid } from "./ui/month-grid.tsx";

const ICON_BUTTON_CLASS =
  "flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-ink-secondary hover:bg-ink/7 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

interface SnoozePickerProps extends SnoozeSurroundings {
  readonly initialMoment: DayTime;
  readonly onChoose: (label: string, moment: DayTime) => void;
  readonly onBack: () => void;
}

function MonthPart(props: {
  readonly moment: DayTime;
  readonly around: SnoozeSurroundings;
  readonly onSelectDay: (dateKey: string) => void;
}) {
  const { moment, around, onSelectDay } = props;
  const today = around.now.dateKey;
  const [browsed, setBrowsed] = useState<{ readonly from: string; readonly dateKey: string }>();
  const shownDateKey = browsed?.from === moment.dateKey ? browsed.dateKey : moment.dateKey;
  const events = useMonthEvents(shownDateKey, around.revision);
  const month = parseDateKey(shownDateKey);
  const browse = (months: number) =>
    setBrowsed({ from: moment.dateKey, dateKey: addMonths(shownDateKey, months) });
  return (
    <>
      <div className="flex items-center pt-2 pr-2 pb-0.5 pl-[18px]">
        <b className="flex-1 text-[13.5px] font-[650]" aria-live="polite">
          {month.monthName} {String(month.year)}
        </b>
        <button
          type="button"
          aria-label="Month before"
          disabled={shownDateKey.slice(0, 7) <= today.slice(0, 7)}
          onClick={() => browse(-1)}
          className={ICON_BUTTON_CLASS}
        >
          <ChevronLeft size={16} strokeWidth={2} />
        </button>
        <button
          type="button"
          aria-label="Month after"
          onClick={() => browse(1)}
          className={ICON_BUTTON_CLASS}
        >
          <ChevronRight size={16} strokeWidth={2} />
        </button>
      </div>
      <div className="px-3.5">
        <MonthGrid
          shownDateKey={shownDateKey}
          selectedDateKey={moment.dateKey}
          todayDateKey={today}
          eventCounts={countEventsPerDate(typeof events === "string" ? [] : events)}
          onSelect={onSelectDay}
        />
      </div>
    </>
  );
}

/** The time in a field. What is typed counts as soon as it is a time. */
function TimeField(props: {
  readonly minutes: number;
  readonly onChange: (minutes: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <input
      type="text"
      aria-label="Time"
      autoComplete="off"
      value={draft ?? formatMinutes(props.minutes)}
      onFocus={(event) => event.target.select()}
      onBlur={() => setDraft(undefined)}
      onChange={(event) => {
        setDraft(event.target.value);
        const minutes = readTypedClock(event.target.value);
        if (minutes !== undefined) props.onChange(minutes);
      }}
      className="h-[34px] w-[62px] shrink-0 rounded-[9px] bg-ink/6 text-center text-[14px] font-semibold text-ink tabular-nums"
    />
  );
}

function TimePart(props: {
  readonly moment: DayTime;
  readonly around: SnoozeSurroundings;
  readonly onChange: (minutes: number) => void;
}) {
  const { moment, around, onChange } = props;
  const events = useMonthEvents(moment.dateKey, around.revision);
  const { bars, clash, freeFrom, status } = readSnoozeDay(moment, events, around);
  const clashBar = bars.find((bar) => bar.id === clash?.event.id);
  const line =
    clashBar === undefined
      ? { label: "You’re free" }
      : { color: clashBar.color, name: clashBar.title };
  return (
    <div className="px-3.5 pt-2.5">
      <DayTimeBar
        minutes={moment.minutes}
        blocks={bars}
        valueText={describeMoment(moment, around.now)}
        labels="hours"
        onChange={onChange}
      />
      <div className="mt-2.5 flex items-center gap-3">
        <TimeField minutes={moment.minutes} onChange={onChange} />
        <div className="min-w-0 flex-1 font-medium">
          <ClashLine
            size="sm"
            {...(status ?? line)}
            wayOut={
              freeFrom === undefined
                ? undefined
                : { label: `Use ${formatMinutes(freeFrom)}`, onClick: () => onChange(freeFrom) }
            }
          />
        </div>
      </div>
    </div>
  );
}

/** Chooses any day and time to come back, by month, by dragging on the day, or by typing. */
export function SnoozePicker(props: SnoozePickerProps) {
  const { initialMoment, onChoose, onBack, ...around } = props;
  const { now, clock } = around;
  const [settled, setSettled] = useState(initialMoment);
  const [text, setText] = useState("");
  const moment = readTypedMoment(text, now, settled) ?? settled;
  const isOver = isPast(moment, clock);

  function settle(next: DayTime): void {
    setSettled(next);
    setText("");
  }

  function selectDay(dateKey: string): void {
    const next = { ...moment, dateKey };
    settle(isPast(next, clock) ? findNextHalfHour(now) : next);
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!isOver) onChoose(describeMoment(moment, now), moment);
      }}
      className="pb-3.5"
    >
      <header className="flex items-center gap-1 border-b border-hairline px-1.5 py-2">
        <button
          type="button"
          aria-label="Back to the list"
          onClick={onBack}
          className={ICON_BUTTON_CLASS}
        >
          <ChevronLeft size={17} strokeWidth={2} />
        </button>
        <input
          type="text"
          aria-label="Type a day and time"
          autoComplete="off"
          placeholder="Friday 3pm"
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="h-[34px] min-w-0 flex-1 bg-transparent px-1 text-[14px] font-semibold text-ink outline-none placeholder:font-medium placeholder:text-ink-muted"
        />
      </header>
      <MonthPart moment={moment} around={around} onSelectDay={selectDay} />
      <TimePart
        moment={moment}
        around={around}
        onChange={(minutes) => settle({ dateKey: moment.dateKey, minutes })}
      />
      <div className="px-3.5 pt-3">
        <ActionButton
          type="submit"
          tone="primary"
          size="lg"
          disabled={isOver}
          className="w-full rounded-full!"
        >
          {`Back ${formatDayInSentence(moment.dateKey, now.dateKey)} at ${formatMinutes(moment.minutes)}`}
        </ActionButton>
      </div>
    </form>
  );
}
