// @effect-diagnostics globalDate:off
import { formatClock, formatDayLabel, timeOnDay } from "./inboxTime.ts";

/** The moment chat labels are relative to, and whether to read clocks in UTC or local time. */
export interface ChatClock {
  readonly nowMs: number;
  readonly useUtc: boolean;
}

const DAY_MS = 86_400_000;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** Counts months from the year 0, so that two of them can be compared. */
function countMonths(atMs: number, useUtc: boolean): number {
  const date = new Date(atMs);
  return useUtc
    ? date.getUTCFullYear() * 12 + date.getUTCMonth()
    : date.getFullYear() * 12 + date.getMonth();
}

/** Names a month, with its year once it is neither this year's nor last month. */
function formatMonthGroup(atMs: number, { nowMs, useUtc }: ChatClock): string {
  const month = countMonths(atMs, useUtc);
  const thisMonth = countMonths(nowMs, useUtc);
  const year = Math.floor(month / 12);
  const name = MONTHS[month % 12] ?? "";
  const isThisYear = year === Math.floor(thisMonth / 12);
  return isThisYear || month === thisMonth - 1 ? name : `${name} ${String(year)}`;
}

/** Where a settled chat is in the list and the time beside it, by when it was last written in. */
export function describeSettledTime(
  atMs: number,
  clock: ChatClock,
): { readonly group: string; readonly time: string } {
  if (atMs <= 0) return { group: "Older", time: "" };
  const { nowMs, useUtc } = clock;
  const shownMs = Math.min(atMs, nowMs);
  const daysAgo = Math.round(
    (timeOnDay(nowMs, {}, useUtc) - timeOnDay(shownMs, {}, useUtc)) / DAY_MS,
  );
  const time = formatClock(shownMs, useUtc);
  if (daysAgo === 0) return { group: "Earlier today", time };
  if (daysAgo === 1) return { group: "Yesterday", time };
  const [weekday = "", day = "", month = ""] = formatDayLabel(shownMs, nowMs, useUtc).split(" ");
  if (daysAgo < 7) return { group: "This week", time: weekday };
  return { group: formatMonthGroup(shownMs, clock), time: `${day} ${month}` };
}
