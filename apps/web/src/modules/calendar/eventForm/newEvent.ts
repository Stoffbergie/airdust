import { readStoredText, storeText } from "../../../ui/behaviour/storedPreference.ts";
import type { AccountSummary } from "../../../workspace/workspaceTypes.ts";
import { getNowMarker, toDateKey } from "../times/calendarDates.ts";
import { atMinute, MINUTE_MS } from "../times/formTimes.ts";
import { isWritableCalendar } from "./calendarEventDraft.ts";
import type { EventPerson, NewEventTarget } from "./eventForm.ts";

const LAST_CALENDAR_KEY = "airdust.calendar.lastUsed";
const HOUR = 60;
const FIRST_HOUR = 9;
const LAST_HOUR = 23;

/**
 * A new event of an hour: the next one today, or the first of another day. It goes in the calendar
 * that was used last, or in none yet.
 */
export function startNewEvent(options: {
  readonly dateKey: string;
  readonly nowMs: number;
  readonly useUtc: boolean;
  readonly accounts: ReadonlyArray<AccountSummary>;
}): NewEventTarget {
  const { dateKey, nowMs, useUtc } = options;
  const nextHour = Math.min(LAST_HOUR, Math.floor(getNowMarker(nowMs, useUtc).hour) + 1);
  const hour = dateKey === toDateKey(nowMs, useUtc) ? nextHour : FIRST_HOUR;
  const startAt = atMinute(dateKey, hour * HOUR, useUtc);
  const lastUsed = readStoredText(LAST_CALENDAR_KEY);
  const calendar = options.accounts.filter(isWritableCalendar).find(({ id }) => id === lastUsed);
  return {
    kind: "new",
    times: { startAt, endAt: startAt + HOUR * MINUTE_MS, isAllDay: false },
    accountId: calendar?.id ?? "",
  };
}

/** A new event with someone invited already. In the last hour of a day it is for tomorrow. */
export function startMeetingWith(
  person: EventPerson,
  context: Omit<Parameters<typeof startNewEvent>[0], "dateKey">,
): NewEventTarget {
  const dateKey = toDateKey(context.nowMs + HOUR * MINUTE_MS, context.useUtc);
  return { ...startNewEvent({ ...context, dateKey }), filled: { people: [person] } };
}

/** Remembers the calendar for the next new event. */
export function rememberCalendar(accountId: string): void {
  storeText(LAST_CALENDAR_KEY, accountId);
}
