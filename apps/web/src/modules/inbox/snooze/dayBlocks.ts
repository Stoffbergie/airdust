import { isAttended } from "@airdust/shared/calendar/calendarLayout";

import { MINUTES_PER_DAY } from "../../../ui/behaviour/dayTime.ts";
import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";

/** The part of one day an event takes, in minutes after midnight. */
export interface DayBlock {
  readonly event: CalendarEventItem;
  readonly from: number;
  readonly until: number;
}

/** What keeps the person busy on a day, the first one first. An event has a piece for each day. */
export function listDayBlocks(
  events: ReadonlyArray<CalendarEventItem>,
  dateKey: string,
): Array<DayBlock> {
  return events
    .filter((event) => event.dateKey === dateKey && isAttended(event) && !event.isAllDay)
    .map((event) => {
      const from = Math.round(event.startHour * 60);
      return { event, from, until: from + event.durationMinutes };
    })
    .sort((a, b) => a.from - b.from || b.until - a.until);
}

export function findBlockAt(
  blocks: ReadonlyArray<DayBlock>,
  minutes: number,
): DayBlock | undefined {
  return blocks.find((block) => block.from <= minutes && block.until > minutes);
}

/** The first moment from `minutes` on with nothing planned. None when the day fills up first. */
export function findFreeFrom(blocks: ReadonlyArray<DayBlock>, minutes: number): number | undefined {
  let free = minutes;
  for (const block of blocks) {
    if (block.from <= free && block.until > free) free = block.until;
  }
  return free < MINUTES_PER_DAY ? free : undefined;
}

/** How many events each date has, for the dots in a month. */
export function countEventsPerDate(
  events: ReadonlyArray<CalendarEventItem>,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const event of events.filter(isAttended)) {
    counts.set(event.dateKey, (counts.get(event.dateKey) ?? 0) + 1);
  }
  return counts;
}
