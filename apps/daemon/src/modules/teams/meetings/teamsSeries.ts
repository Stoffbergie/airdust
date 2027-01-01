// @effect-diagnostics globalDate:off
import type { NewCalendarRepeat } from "@airdust/contracts";

/**
 * Whether Teams was seen to take a meeting that repeats exactly as it is written here. Until then
 * one with other people is refused, because nobody could tell what they were sent.
 */
export const CAN_SEND_SERIES: boolean = false;

/** The numbers Teams has for the kinds of pattern. */
const WEEKLY = 2;
const MONTHLY = 3;

/** The days a meeting comes back on, read from the date the first one starts on. */
function describePattern(repeats: NewCalendarRepeat, date: string) {
  const day = new Date(`${date}T00:00:00Z`);
  if (repeats === "monthly") {
    return { patternType: MONTHLY, monthly: { interval: 1, dayOfMonth: day.getUTCDate() } };
  }
  const interval = repeats === "biweekly" ? 2 : 1;
  return { patternType: WEEKLY, weekly: { interval, daysOfTheWeek: [day.getUTCDay()] } };
}

/**
 * Says to Teams whether a meeting comes back, and when. `startTime` is the start of the first one
 * as Teams gets it, on the clock of the meeting. A series without a last day has no end.
 */
export function describeSeries(
  repeats: NewCalendarRepeat | undefined,
  startTime: string,
  lastDate?: string,
): Record<string, unknown> {
  if (repeats === undefined) return { eventType: "Single" };
  const date = startTime.slice(0, 10);
  const offset = startTime.slice(19);
  const toMidnight = (day: string) => `${day}T00:00:00${offset}`;
  return {
    eventType: "RecurringMaster",
    eventRecurrencePattern: describePattern(repeats, date),
    eventRecurrenceRange: {
      startDate: toMidnight(date),
      ...(lastDate !== undefined && { endDate: toMidnight(lastDate) }),
    },
  };
}
