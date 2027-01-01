import { useState } from "react";

import { toDateKey } from "../calendar/times/calendarDates.ts";
import { DayPicker } from "../calendar/times/DayPicker.tsx";
import { nameDay, nameMoment } from "../calendar/times/formTimes.ts";
import { TimePicker } from "../calendar/times/TimePicker.tsx";
import { START_PICKS } from "../calendar/times/timePicks.ts";
import { FREE_TIME_DAYS, findFreeTimes } from "./freeTaskTimes.ts";
import type { BusyTime } from "./reminderDay.ts";
import type { ShownClock } from "./reminderLabels.ts";
import { useBusyDays } from "./useDayEvents.ts";
import { resolveSlotTimestamp } from "./useReminderDay.ts";

const NO_DAYS: ReadonlySet<string> = new Set();
const NEW_TIME_MINUTE = 9 * 60;
const CHOICE =
  "flex h-8 w-full cursor-pointer items-center rounded-[8px] px-2.5 text-left text-[13px] font-medium text-ink tabular-nums hover:bg-soft";

/** Keeps the keys working when one choice makes room for the next. */
function focusPicker(box: HTMLDivElement | null): void {
  box?.querySelector<HTMLElement>('input, [tabindex="0"]')?.focus();
}

/** Offers a few free moments for a task, and any other day and time. */
export function TaskTimeChoices(props: {
  readonly clock: ShownClock;
  /** Goes up whenever the calendar has loaded something newer. */
  readonly revision: number;
  /** The times of other tasks, which are not free either. */
  readonly taken: ReadonlyArray<BusyTime>;
  readonly onPick: (dueAt: number) => void;
}) {
  const { clock, onPick } = props;
  const todayKey = toDateKey(clock.nowMs, clock.useUtc);
  const [step, setStep] = useState<"free" | "day" | "time">("free");
  const [dateKey, setDateKey] = useState(todayKey);
  const [monthKey, setMonthKey] = useState(todayKey);
  const [hasPassed, setHasPassed] = useState(false);
  const readDay = useBusyDays({ fromDateKey: todayKey, dayCount: FREE_TIME_DAYS }, props.revision);

  if (step === "day") {
    return (
      <div key="day" ref={focusPicker}>
        <DayPicker
          chosenKey={dateKey}
          todayKey={todayKey}
          monthKey={monthKey}
          busyDays={NO_DAYS}
          onChangeMonth={setMonthKey}
          onPick={(picked) => {
            setDateKey(picked);
            setHasPassed(false);
            setStep("time");
          }}
        />
      </div>
    );
  }
  if (step === "time") {
    return (
      <div key="time" ref={focusPicker}>
        <button type="button" onClick={() => setStep("day")} className={CHOICE}>
          {nameDay(dateKey, todayKey, "long")}
        </button>
        <TimePicker
          minute={NEW_TIME_MINUTE}
          picks={START_PICKS}
          onPick={(minute) => {
            const dueAt = resolveSlotTimestamp(dateKey, minute, clock);
            setHasPassed(dueAt === undefined);
            if (dueAt !== undefined) onPick(dueAt);
          }}
        />
        {hasPassed && (
          <p role="status" className="px-2.5 pt-1.5 text-[12.5px] text-danger">
            That time has passed
          </p>
        )}
      </div>
    );
  }
  return (
    <>
      {findFreeTimes({ readDay, taken: props.taken, clock }).map((dueAt) => (
        <button key={dueAt} type="button" onClick={() => onPick(dueAt)} className={CHOICE}>
          {nameMoment(dueAt, todayKey, clock.useUtc)}
        </button>
      ))}
      <button type="button" onClick={() => setStep("day")} className={`${CHOICE} text-ink-muted`}>
        Another time
      </button>
    </>
  );
}
