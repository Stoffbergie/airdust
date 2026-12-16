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

/** One column in a Monday–Friday or 3-day/7-day grid. */
export interface CalendarWeekCol {
  readonly key: string;
  readonly dateKey: string;
  readonly day: number;
  readonly inMonth: boolean;
  readonly label: string;
  readonly today: boolean;
}

/** Formats an exact `YYYY-MM-DD` date key from calendar parts. */
export function formatDateKeyParts(year: number, monthIndex: number, day: number): string {
  return `${String(year)}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Derives current year, month names, day count, and now-line coordinates from `nowMs`. */
export function getCalendarMonthMeta(nowMs: number, useUtc = true): CalendarMonthMeta {
  const d = new Date(nowMs);
  const year = useUtc ? d.getUTCFullYear() : d.getFullYear();
  const monthIndex = useUtc ? d.getUTCMonth() : d.getMonth();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const hours = useUtc ? d.getUTCHours() : d.getHours();
  const mins = useUtc ? d.getUTCMinutes() : d.getMinutes();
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
export function formatCalendarDayHeading(nowMs: number, dayOfMonth: number, useUtc = true): string {
  const meta = getCalendarMonthMeta(nowMs, useUtc);
  const d = new Date(Date.UTC(meta.year, meta.monthIndex, dayOfMonth));
  const dow = FULL_DAYS[d.getUTCDay()] ?? "Monday";
  return `${dow}, ${String(dayOfMonth)} ${meta.monthName}`;
}

/** Computes the ISO-8601 week number for `dayOfMonth` in the month anchored by `nowMs`. */
export function getIsoWeekNumber(nowMs: number, dayOfMonth: number, useUtc = true): number {
  const meta = getCalendarMonthMeta(nowMs, useUtc);
  const target = new Date(Date.UTC(meta.year, meta.monthIndex, dayOfMonth));
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

/** Builds Monday-first 35- or 42-cell month grid for the month anchored by `nowMs`. */
export function buildMonthCells(nowMs: number, useUtc = true): Array<CalendarGridCell> {
  const meta = getCalendarMonthMeta(nowMs, useUtc);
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
export function buildPeriodCols(options: {
  readonly nowMs: number;
  readonly selectedDay: number;
  readonly todayDayOfMonth: number;
  readonly count: 3 | 7;
  readonly useUtc?: boolean | undefined;
}): Array<CalendarWeekCol> {
  const { nowMs, selectedDay, todayDayOfMonth, count, useUtc = true } = options;
  const meta = getCalendarMonthMeta(nowMs, useUtc);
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
    const dateKey = formatDateKeyParts(dt.getUTCFullYear(), dt.getUTCMonth(), day);
    return {
      key: dateKey,
      dateKey,
      day,
      inMonth,
      label: `${dow} ${String(day)}`,
      today: inMonth && day === todayDayOfMonth,
    };
  });
}
