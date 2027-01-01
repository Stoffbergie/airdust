import { isAttended } from "@airdust/shared/calendar/calendarLayout";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";

/** Words before the name of a day off. Another name in front makes it the day off of that person. */
const BEFORE = String.raw`(?:(?:i['’]?m|i am|my|on|annual|sick|paid|family|parental|public|half) )*`;
const DAY_OFF = String.raw`(?:leave(?! (?:for|at|to)\b)|vacation|holidays?(?! party)|(?:a )?days? off|time off|off|ooo|out of (?:the )?office|pto|verlof|vakansie|vakantie|urlaub)`;
const DAY_OFF_RE = new RegExp(`^${BEFORE}${DAY_OFF}(?![\\p{L}\\d-])`, "iu");

/** The all-day event that says the person is off that day. The calendar itself does not show it. */
export function findDayOff(
  events: ReadonlyArray<CalendarEventItem>,
  dateKey: string,
): CalendarEventItem | undefined {
  return events.find(
    (event) =>
      event.dateKey === dateKey &&
      event.isAllDay &&
      event.canEdit &&
      isAttended(event) &&
      DAY_OFF_RE.test(event.title.trim()),
  );
}
