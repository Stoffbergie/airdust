import { isAttended } from "@airdust/shared/calendar/calendarLayout";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { recomputeVisibleOverlapColumns } from "../views/calendarGridLayout.ts";

const FIRST_MINUTE = 8 * 60;
const LAST_MINUTE = 19 * 60;
const DAY_MINUTES = 24 * 60;
const FACES_SPACE = 40;
const PLAIN_SPACE = 12;
const SPACE_BELOW = 10;
const WIDEST_LANE = 26;
const LANES_SPACE = 104;

/** When something is on a day, in minutes since midnight. */
export interface MinuteSpan {
  readonly from: number;
  readonly to: number;
}

/** What of a day is on screen: 8 to 19, or longer when something is earlier or later. */
export function findShownHours(spans: ReadonlyArray<MinuteSpan>): MinuteSpan {
  const from = Math.min(FIRST_MINUTE, ...spans.map((span) => Math.floor(span.from / 60) * 60));
  const to = Math.max(LAST_MINUTE, ...spans.map((span) => Math.ceil(span.to / 60) * 60));
  return { from: Math.max(0, from), to: Math.min(DAY_MINUTES, to) };
}

/** The hour lines. Every other one once there are too many to read. */
export function listHours({ from, to }: MinuteSpan): ReadonlyArray<number> {
  const step = to - from > 15 * 60 ? 120 : 60;
  return Array.from(
    { length: Math.floor((to - from) / step) + 1 },
    (_, index) => from + index * step,
  );
}

/** Where the minutes of a day are in the panel, as CSS, so it fits any height. */
export function createMinuteScale(shown: MinuteSpan, hasFaces: boolean) {
  const above = hasFaces ? FACES_SPACE : PLAIN_SPACE;
  const free = `(100% - ${String(above + SPACE_BELOW)}px)`;
  const share = (minutes: number) => String(minutes / (shown.to - shown.from));
  const clamp = (minute: number) => Math.min(shown.to, Math.max(shown.from, minute));
  return {
    toTop: (minute: number, gap = 0) =>
      `calc(${String(above + gap)}px + ${free} * ${share(clamp(minute) - shown.from)})`,
    toHeight: ({ from, to }: MinuteSpan, gap = 0) =>
      `calc(${free} * ${share(clamp(to) - clamp(from))} - ${String(gap)}px)`,
    /** How many minutes a distance on screen stands for. */
    toMinutes: (px: number, panelHeight: number) =>
      (px / (panelHeight - above - SPACE_BELOW)) * (shown.to - shown.from),
  };
}

/** The width of the lane of one person. More people get narrower lanes. */
export function laneWidth(people: number): number {
  return people === 0 ? 0 : Math.min(WIDEST_LANE, LANES_SPACE / people);
}

/** The timed events of a day that the reader goes to, next to each other where they overlap. */
export function layoutDay(events: ReadonlyArray<CalendarEventItem>, dateKey: string) {
  return recomputeVisibleOverlapColumns(
    events.filter((event) => event.dateKey === dateKey && isAttended(event) && !event.isAllDay),
  ).map((event) => {
    const from = Math.round(event.startHour * 60);
    return { event, span: { from, to: Math.min(DAY_MINUTES, from + event.durationMinutes) } };
  });
}
