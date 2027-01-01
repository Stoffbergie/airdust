import { useState } from "react";

import {
  type DayTime,
  findNextHalfHour,
  formatMinutes,
  isPast,
  onDay,
  toShownTime,
} from "../../../ui/behaviour/dayTime.ts";
import { ClashLine } from "../../../ui/clash-line.tsx";
import { ActionButton } from "../../../ui/controls/action-button.tsx";
import { MonthGrid } from "../../../ui/controls/month-grid.tsx";
import { DayTimeBar } from "../../../ui/day-time-bar.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import {
  addMonths,
  formatDayInSentence,
  parseDateKey,
} from "../../calendar/times/calendarDates.ts";
import { readTypedClock, readTypedMoment } from "../../calendar/times/typedTime.ts";
import { countEventsPerDate } from "./dayBlocks.ts";
import {
  describeMoment,
  findEarliest,
  readSnoozeDay,
  type SnoozeSurroundings,
  TYPING_HINT,
} from "./snoozeDay.ts";
import { type MonthEvents, useMonthEvents } from "./useSnoozeData.ts";

const ICON_BUTTON_CLASS =
  "flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-ink-secondary hover:bg-ink/7 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

function isNoTime(draft: string | undefined): boolean {
  return draft !== undefined && readTypedClock(draft) === undefined;
}

interface SnoozePickerProps extends SnoozeSurroundings {
  readonly initialMoment: DayTime;
  readonly onChoose: (label: string, moment: DayTime) => void;
  readonly onBack: () => void;
}

function MonthPart(props: {
  readonly today: string;
  readonly shownDateKey: string;
  readonly selectedDateKey: string;
  readonly events: MonthEvents;
  readonly onBrowse: (dateKey: string) => void;
  readonly onSelectDay: (dateKey: string) => void;
}) {
  const { today, shownDateKey, events } = props;
  const month = parseDateKey(shownDateKey);
  const browse = (months: number) => props.onBrowse(addMonths(shownDateKey, months));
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
          <Icon name="chevron-left" />
        </button>
        <button
          type="button"
          aria-label="Month after"
          onClick={() => browse(1)}
          className={ICON_BUTTON_CLASS}
        >
          <Icon name="chevron-right" />
        </button>
      </div>
      <div className="px-3.5">
        <MonthGrid
          shownDateKey={shownDateKey}
          selectedDateKey={props.selectedDateKey}
          todayDateKey={today}
          eventCounts={countEventsPerDate(typeof events === "string" ? [] : events.events)}
          onSelect={props.onSelectDay}
        />
      </div>
    </>
  );
}

/** The time in a field. What is typed counts as soon as it is a time, and stays until it is one. */
function TimeField(props: {
  readonly minutes: number;
  /** What is typed, while that is not written as the time itself. */
  readonly draft: string | undefined;
  readonly onType: (draft: string | undefined) => void;
}) {
  const { minutes, draft, onType } = props;
  const isUnclear = isNoTime(draft);
  return (
    <input
      type="text"
      aria-label="Time"
      aria-invalid={isUnclear}
      autoComplete="off"
      value={draft ?? formatMinutes(minutes)}
      onFocus={(event) => event.target.select()}
      onBlur={() => {
        if (!isUnclear) onType(undefined);
      }}
      onChange={(event) => onType(event.target.value)}
      className="h-[34px] w-[62px] shrink-0 rounded-[9px] bg-ink/6 text-center text-[14px] font-semibold text-ink tabular-nums outline-none focus:bg-ink/10"
    />
  );
}

function TimePart(props: {
  readonly moment: DayTime;
  readonly around: SnoozeSurroundings;
  readonly events: MonthEvents;
  /** The typed line is no time, so nothing is said about the one that was chosen before. */
  readonly isUnclear: boolean;
  readonly timeDraft: string | undefined;
  readonly onTypeTime: (draft: string | undefined) => void;
  readonly onChange: (minutes: number) => void;
}) {
  const { moment, around, events, timeDraft, onChange } = props;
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
        earliest={findEarliest(moment.dateKey, around.now)}
        onChange={onChange}
      />
      {props.isUnclear ? (
        <p role="status" className="mt-2.5 flex h-[34px] items-center text-[13px] text-ink-muted">
          {TYPING_HINT}
        </p>
      ) : (
        <div className="mt-2.5 flex items-center gap-3">
          <TimeField minutes={moment.minutes} draft={timeDraft} onType={props.onTypeTime} />
          <div className="min-w-0 flex-1 font-medium">
            {isNoTime(timeDraft) ? (
              <p role="status" className="text-[13px] font-normal text-ink-muted">
                Try “9:30” or “3pm”
              </p>
            ) : (
              <ClashLine
                size="sm"
                {...(status ?? line)}
                wayOut={
                  freeFrom === undefined
                    ? undefined
                    : { label: `Use ${formatMinutes(freeFrom)}`, onClick: () => onChange(freeFrom) }
                }
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Chooses any day and time to come back, by month, by dragging on the day, or by typing. */
export function SnoozePicker(props: SnoozePickerProps) {
  const { initialMoment, onChoose, onBack, ...around } = props;
  const { now, clock, revision } = around;
  const [settled, setSettled] = useState(initialMoment);
  const [text, setText] = useState("");
  const [timeDraft, setTimeDraft] = useState<string>();
  /** A date in the month that is looked at, once that is not the month of the chosen day. */
  const [browsedDateKey, setBrowsedDateKey] = useState<string>();
  const typed = readTypedMoment(text, clock, settled);
  const baseMoment = typed ?? settled;
  const draftMinutes = timeDraft === undefined ? undefined : readTypedClock(timeDraft);
  const moment =
    draftMinutes === undefined || draftMinutes === baseMoment.minutes
      ? baseMoment
      : toShownTime(onDay(baseMoment.dateKey, draftMinutes), clock);
  const isUnclear = text.trim() !== "" && typed === undefined;
  const canChoose = !isUnclear && !isNoTime(timeDraft) && !isPast(moment, clock);

  const shownDateKey = browsedDateKey ?? moment.dateKey;
  const isDayShown = shownDateKey.slice(0, 7) === moment.dateKey.slice(0, 7);
  const shownEvents = useMonthEvents(shownDateKey, revision);
  const otherEvents = useMonthEvents(isDayShown ? undefined : moment.dateKey, revision);

  function settle(next: DayTime): void {
    setSettled(toShownTime(next, clock));
    setText("");
    setTimeDraft(undefined);
  }

  function typeMoment(nextText: string): void {
    setText(nextText);
    setTimeDraft(undefined);
    setBrowsedDateKey(undefined);
  }

  function typeTime(draft: string | undefined): void {
    if (draft === undefined) settle(moment);
    else setTimeDraft(draft);
  }

  function selectDay(dateKey: string): void {
    const next: DayTime =
      dateKey === moment.dateKey ? moment : { dateKey, minutes: moment.minutes };
    const laterToday = toShownTime(findNextHalfHour(now), clock);
    settle(isPast(next, clock) && laterToday.dateKey === dateKey ? laterToday : next);
    setBrowsedDateKey(undefined);
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (canChoose) onChoose(describeMoment(moment, now), moment);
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
          <Icon name="chevron-left" />
        </button>
        <input
          type="text"
          aria-label="Type a day and time"
          autoComplete="off"
          placeholder="Friday 3pm"
          value={text}
          onChange={(event) => typeMoment(event.target.value)}
          className="h-[34px] min-w-0 flex-1 bg-transparent px-1 text-[14px] font-semibold text-ink outline-none placeholder:font-medium placeholder:text-ink-muted"
        />
      </header>
      <MonthPart
        today={now.dateKey}
        shownDateKey={shownDateKey}
        selectedDateKey={moment.dateKey}
        events={shownEvents}
        onBrowse={setBrowsedDateKey}
        onSelectDay={selectDay}
      />
      <TimePart
        moment={moment}
        around={around}
        events={isDayShown ? shownEvents : otherEvents}
        isUnclear={isUnclear}
        timeDraft={timeDraft}
        onTypeTime={typeTime}
        onChange={(minutes) => settle(onDay(moment.dateKey, minutes))}
      />
      <div className="px-3.5 pt-3">
        <ActionButton
          type="submit"
          tone="primary"
          size="lg"
          disabled={!canChoose}
          className="w-full rounded-full!"
        >
          {`Back ${formatDayInSentence(moment.dateKey, now.dateKey)} at ${formatMinutes(moment.minutes)}`}
        </ActionButton>
      </div>
    </form>
  );
}
