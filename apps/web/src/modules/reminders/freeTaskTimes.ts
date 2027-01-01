import { addDays, parseDateKey, toDateKey } from "../calendar/times/calendarDates.ts";
import { toMinute } from "../calendar/times/formTimes.ts";
import { type BusyTime, findFreeFrom, roundUpToStep } from "./reminderDay.ts";
import type { ShownClock } from "./reminderLabels.ts";
import { resolveSlotTimestamp } from "./useReminderDay.ts";

/** How far ahead free moments are looked for. */
export const FREE_TIME_DAYS = 7;
const MAX_CHOICES = 3;
const WORKING_HOURS = { from: 9 * 60, to: 18 * 60 };
const WEEKEND: ReadonlyArray<number> = [0, 6];

/** The first free moment of each of the coming days, for three days. Weekends are left alone. */
export function findFreeTimes(options: {
  /** The events of a day, or nothing while it is being read. */
  readonly readDay: (dateKey: string) => ReadonlyArray<BusyTime> | undefined;
  readonly taken: ReadonlyArray<BusyTime>;
  readonly clock: ShownClock;
}): ReadonlyArray<number> {
  const { readDay, taken, clock } = options;
  const todayKey = toDateKey(clock.nowMs, clock.useUtc);
  const nowMinute = toMinute(clock.nowMs, todayKey, clock.useUtc);
  return Array.from({ length: FREE_TIME_DAYS }, (_, index) => addDays(todayKey, index))
    .filter((dateKey) => dateKey === todayKey || !WEEKEND.includes(parseDateKey(dateKey).weekday))
    .flatMap((dateKey) => {
      const events = readDay(dateKey);
      if (events === undefined) return [];
      const resolveSlot = (minute: number) => resolveSlotTimestamp(dateKey, minute, clock);
      const earliest = dateKey === todayKey ? roundUpToStep(nowMinute + 1) : 0;
      const minute = findFreeFrom([...events, ...taken], {
        start: Math.max(WORKING_HOURS.from, earliest),
        direction: 1,
        range: WORKING_HOURS,
        resolveSlot,
      });
      const dueAt = minute === undefined ? undefined : resolveSlot(minute);
      return dueAt === undefined ? [] : [dueAt];
    })
    .slice(0, MAX_CHOICES);
}
