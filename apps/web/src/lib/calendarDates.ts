// @effect-diagnostics globalDate:off
const FULL_DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const FULL_MONTHS = [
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

/** Derived UTC calendar month metadata anchored to `nowMs`. */
export interface CalendarMonthMeta {
  readonly year: number;
  readonly monthIndex: number;
  readonly monthName: string;
  readonly monthShort: string;
  readonly daysInMonth: number;
  readonly nowHour: number;
  readonly nowLabel: string;
}

/** One cell in a Monday-first mini or full month calendar grid. */
export interface CalendarGridCell {
  readonly key: string;
  readonly day: number;
  readonly out: boolean;
}

/** One column in a Monday–Friday work week grid. */
export interface CalendarWeekCol {
  readonly key: string;
  readonly day: number;
  readonly inMonth: boolean;
  readonly label: string;
  readonly today: boolean;
}

/** Derives current year, month names, day count, and now-line coordinates from `nowMs`. */
export function getCalendarMonthMeta(nowMs: number): CalendarMonthMeta {
  const d = new Date(nowMs);
  const year = d.getUTCFullYear();
  const monthIndex = d.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const hours = d.getUTCHours();
  const mins = d.getUTCMinutes();
  return {
    year,
    monthIndex,
    monthName: FULL_MONTHS[monthIndex] ?? "January",
    monthShort: SHORT_MONTHS[monthIndex] ?? "Jan",
    daysInMonth,
    nowHour: hours + mins / 60,
    nowLabel: `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`,
  };
}

/** Formats a day heading such as `Tuesday, 8 December` for a given `dayOfMonth`. */
export function formatCalendarDayHeading(nowMs: number, dayOfMonth: number): string {
  const meta = getCalendarMonthMeta(nowMs);
  const d = new Date(Date.UTC(meta.year, meta.monthIndex, dayOfMonth));
  const dow = FULL_DAYS[d.getUTCDay()] ?? "Monday";
  return `${dow}, ${String(dayOfMonth)} ${meta.monthName}`;
}

/** Computes the ISO-8601 week number for `dayOfMonth` in the month anchored by `nowMs`. */
export function getIsoWeekNumber(nowMs: number, dayOfMonth: number): number {
  const meta = getCalendarMonthMeta(nowMs);
  const target = new Date(Date.UTC(meta.year, meta.monthIndex, dayOfMonth));
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

/** Builds Monday-first 35- or 42-cell month grid for the month anchored by `nowMs`. */
export function buildMonthCells(nowMs: number): Array<CalendarGridCell> {
  const meta = getCalendarMonthMeta(nowMs);
  const firstDow = new Date(Date.UTC(meta.year, meta.monthIndex, 1)).getUTCDay();
  const leading = firstDow === 0 ? 6 : firstDow - 1;
  const prevDays = new Date(Date.UTC(meta.year, meta.monthIndex, 0)).getUTCDate();
  const cells: Array<CalendarGridCell> = [];
  for (let i = leading - 1; i >= 0; i -= 1) {
    const day = prevDays - i;
    cells.push({ key: `p-${String(day)}`, day, out: true });
  }
  for (let day = 1; day <= meta.daysInMonth; day += 1) {
    cells.push({ key: `c-${String(day)}`, day, out: false });
  }
  const total = cells.length <= 35 ? 35 : 42;
  let nextDay = 1;
  while (cells.length < total) {
    cells.push({ key: `n-${String(nextDay)}`, day: nextDay, out: true });
    nextDay += 1;
  }
  return cells;
}

const ALL_WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** Formats the host local GMT offset such as `GMT+4` or `GMT-5`. */
export function formatLocalGmtOffset(): string {
  const offsetMin = -new Date().getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const absHrs = Math.floor(Math.abs(offsetMin) / 60);
  return `GMT${sign}${String(absHrs)}`;
}

/** Builds 3-day or 7-day calendar columns anchored around `selectedDay`. */
export function buildPeriodCols(
  nowMs: number,
  selectedDay: number,
  todayDayOfMonth: number,
  count: 3 | 7,
): Array<CalendarWeekCol> {
  const meta = getCalendarMonthMeta(nowMs);
  const startDay =
    count === 3
      ? selectedDay
      : (() => {
          const dow = new Date(Date.UTC(meta.year, meta.monthIndex, selectedDay)).getUTCDay();
          const monOffset = dow === 0 ? 6 : dow - 1;
          return selectedDay - monOffset;
        })();
  return Array.from({ length: count }, (_, idx) => {
    const dt = new Date(Date.UTC(meta.year, meta.monthIndex, startDay + idx));
    const inMonth = dt.getUTCMonth() === meta.monthIndex && dt.getUTCFullYear() === meta.year;
    const day = dt.getUTCDate();
    const dow = ALL_WEEKDAY_SHORT[dt.getUTCDay()] ?? "Mon";
    return {
      key: `${String(dt.getUTCFullYear())}-${String(dt.getUTCMonth())}-${String(day)}`,
      day,
      inMonth,
      label: `${dow} ${String(day)}`,
      today: inMonth && day === todayDayOfMonth,
    };
  });
}
