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

function formatCalendarDayHeading(nowMs: number, dayOfMonth: number, useUtc = true): string {
  const meta = getCalendarMonthMeta(nowMs, useUtc);
  const d = new Date(Date.UTC(meta.year, meta.monthIndex, dayOfMonth));
  const dow = FULL_DAYS[d.getUTCDay()] ?? "Monday";
  return `${dow}, ${String(dayOfMonth)} ${meta.monthName}`;
}

/** Formats a heading for Day, Work Week, or Week views without ISO week codes. */
export function formatCalendarPeriodHeading(options: {
  readonly nowMs: number;
  readonly selectedDay: number;
  readonly viewMode: "day" | "work-week" | "week";
  readonly useUtc?: boolean | undefined;
}): string {
  const useUtc = options.useUtc ?? true;
  if (options.viewMode === "day") {
    return formatCalendarDayHeading(options.nowMs, options.selectedDay, useUtc);
  }
  const meta = getCalendarMonthMeta(options.nowMs, useUtc);
  const dow = new Date(Date.UTC(meta.year, meta.monthIndex, options.selectedDay)).getUTCDay();
  const monOffset = dow === 0 ? 6 : dow - 1;
  const startDt = new Date(Date.UTC(meta.year, meta.monthIndex, options.selectedDay - monOffset));
  const spanDays = options.viewMode === "work-week" ? 4 : 6;
  const endDt = new Date(
    Date.UTC(startDt.getUTCFullYear(), startDt.getUTCMonth(), startDt.getUTCDate() + spanDays),
  );
  const startMonth = SHORT_MONTHS[startDt.getUTCMonth()] ?? "Jan";
  const endMonthFull = FULL_MONTHS[endDt.getUTCMonth()] ?? "January";
  const endMonthShort = SHORT_MONTHS[endDt.getUTCMonth()] ?? "Jan";
  if (startDt.getUTCMonth() === endDt.getUTCMonth()) {
    return `${String(startDt.getUTCDate())} – ${String(endDt.getUTCDate())} ${endMonthFull}`;
  }
  return `${String(startDt.getUTCDate())} ${startMonth} – ${String(endDt.getUTCDate())} ${endMonthShort}`;
}

/** Formats an event date key (`YYYY-MM-DD`) into `17 Dec 2026`. */
export function formatDateKeyDisplay(dateKey: string): string {
  const parts = dateKey.split("-");
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  if (!Number.isFinite(year) || !Number.isFinite(monthIdx) || !Number.isFinite(day)) {
    return dateKey;
  }
  return `${String(day)} ${SHORT_MONTHS[monthIdx] ?? "Jan"} ${String(year)}`;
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

/** Builds 5-day (Mon–Fri) or 7-day (Mon–Sun) calendar columns for the week of `selectedDay`. */
export function buildPeriodCols(options: {
  readonly nowMs: number;
  readonly selectedDay: number;
  readonly todayDayOfMonth: number;
  readonly count: 5 | 7;
  readonly useUtc?: boolean | undefined;
}): Array<CalendarWeekCol> {
  const { nowMs, selectedDay, todayDayOfMonth, count, useUtc = true } = options;
  const meta = getCalendarMonthMeta(nowMs, useUtc);
  const dow = new Date(Date.UTC(meta.year, meta.monthIndex, selectedDay)).getUTCDay();
  const monOffset = dow === 0 ? 6 : dow - 1;
  const startDay = selectedDay - monOffset;
  return Array.from({ length: count }, (_, idx) => {
    const dt = new Date(Date.UTC(meta.year, meta.monthIndex, startDay + idx));
    const inMonth = dt.getUTCMonth() === meta.monthIndex && dt.getUTCFullYear() === meta.year;
    const day = dt.getUTCDate();
    const weekday = ALL_WEEKDAY_SHORT[dt.getUTCDay()] ?? "Mon";
    const dateKey = formatDateKeyParts(dt.getUTCFullYear(), dt.getUTCMonth(), day);
    return {
      key: dateKey,
      dateKey,
      day,
      inMonth,
      label: `${weekday} ${String(day)}`,
      today: inMonth && day === todayDayOfMonth,
    };
  });
}
