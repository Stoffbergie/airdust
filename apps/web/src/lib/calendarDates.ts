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

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_GRID_DAYS = 42;

/** One cell in the Monday-first month grid. */
export interface CalendarGridCell {
  readonly dateKey: string;
  readonly day: number;
  readonly out: boolean;
}

/** One day column in the Work Week or Week grid. */
export interface CalendarWeekCol {
  readonly dateKey: string;
  readonly label: string;
  readonly today: boolean;
}

/** Formats an exact `YYYY-MM-DD` date key from calendar parts. */
function formatDateKeyParts(year: number, monthIndex: number, day: number): string {
  return `${String(year)}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The date an instant falls on, in the zone the calendar is shown in. */
export function toDateKey(ms: number, useUtc: boolean): string {
  const d = new Date(ms);
  return useUtc
    ? formatDateKeyParts(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
    : formatDateKeyParts(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Splits a date key into calendar parts and names. */
export function parseDateKey(dateKey: string) {
  const [year = Number.NaN, month = Number.NaN, day = Number.NaN] = dateKey.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return {
    year,
    monthIndex: month - 1,
    day,
    weekday,
    monthName: FULL_MONTHS[month - 1] ?? "January",
    monthShort: SHORT_MONTHS[month - 1] ?? "Jan",
  };
}

/** Moves a date by whole days. */
export function addDays(dateKey: string, days: number): string {
  const { year, monthIndex, day } = parseDateKey(dateKey);
  return toDateKey(Date.UTC(year, monthIndex, day + days), true);
}

/** Moves a date by whole months, staying inside a shorter month. */
export function addMonths(dateKey: string, months: number): string {
  const { year, monthIndex, day } = parseDateKey(dateKey);
  const daysInTarget = new Date(Date.UTC(year, monthIndex + months + 1, 0)).getUTCDate();
  return toDateKey(Date.UTC(year, monthIndex + months, Math.min(day, daysInTarget)), true);
}

/** The date itself, or the Friday before when it is in a weekend. */
export function toWorkday(dateKey: string): string {
  const { weekday } = parseDateKey(dateKey);
  if (weekday === 0) return addDays(dateKey, -2);
  return weekday === 6 ? addDays(dateKey, -1) : dateKey;
}

function mondayOf(dateKey: string): string {
  return addDays(dateKey, -((parseDateKey(dateKey).weekday + 6) % 7));
}

/** Position and label of the line that marks the current time. */
export function getNowMarker(nowMs: number, useUtc: boolean) {
  const d = new Date(nowMs);
  const hours = useUtc ? d.getUTCHours() : d.getHours();
  const minutes = useUtc ? d.getUTCMinutes() : d.getMinutes();
  return {
    hour: hours + minutes / 60,
    label: `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
  };
}

/** Heading for the shown period. The year appears once it is not the current one. */
export function formatCalendarPeriodHeading(options: {
  readonly selectedDateKey: string;
  readonly todayDateKey: string;
  readonly viewMode: "day" | "work-week" | "week";
}): string {
  const { selectedDateKey, viewMode } = options;
  const thisYear = parseDateKey(options.todayDateKey).year;
  const yearSuffix = (year: number) => (year === thisYear ? "" : ` ${String(year)}`);
  if (viewMode === "day") {
    const { weekday, day, monthName, year } = parseDateKey(selectedDateKey);
    return `${FULL_DAYS[weekday] ?? "Monday"}, ${String(day)} ${monthName}${yearSuffix(year)}`;
  }
  const monday = mondayOf(selectedDateKey);
  const start = parseDateKey(monday);
  const end = parseDateKey(addDays(monday, viewMode === "work-week" ? 4 : 6));
  if (start.monthIndex === end.monthIndex) {
    return `${String(start.day)} – ${String(end.day)} ${end.monthName}${yearSuffix(end.year)}`;
  }
  const startYear = start.year === end.year ? "" : yearSuffix(start.year);
  return `${String(start.day)} ${start.monthShort}${startYear} – ${String(end.day)} ${end.monthShort}${yearSuffix(end.year)}`;
}

/** Names a date in full: `Today`, `Tomorrow` or `Thursday 10 December`, with the year if it differs. */
export function formatDayName(dateKey: string, todayDateKey: string): string {
  if (dateKey === todayDateKey) return "Today";
  if (dateKey === addDays(todayDateKey, 1)) return "Tomorrow";
  const { weekday, day, monthName, year } = parseDateKey(dateKey);
  const name = `${FULL_DAYS[weekday] ?? "Monday"} ${String(day)} ${monthName}`;
  return year === parseDateKey(todayDateKey).year ? name : `${name} ${String(year)}`;
}

/** Names a date inside a sentence: `today`, `tomorrow`, `Thursday` within a week, or in full. */
export function formatDayInSentence(dateKey: string, todayDateKey: string): string {
  const name = formatDayName(dateKey, todayDateKey);
  if (name === "Today" || name === "Tomorrow") return name.toLowerCase();
  const isWithinWeek = dateKey < addDays(todayDateKey, 7);
  return isWithinWeek ? (FULL_DAYS[parseDateKey(dateKey).weekday] ?? name) : name;
}

/** Formats an event date key (`YYYY-MM-DD`) into `17 Dec 2026`. */
export function formatDateKeyDisplay(dateKey: string): string {
  const { day, monthShort, year } = parseDateKey(dateKey);
  return Number.isFinite(day) ? `${String(day)} ${monthShort} ${String(year)}` : dateKey;
}

/** The six Monday-first weeks around a date's month. They hold every week that can be on screen. */
export function buildMonthCells(dateKey: string): Array<CalendarGridCell> {
  const { year, monthIndex } = parseDateKey(dateKey);
  const first = mondayOf(formatDateKeyParts(year, monthIndex, 1));
  return Array.from({ length: MONTH_GRID_DAYS }, (_, index) => {
    const cellKey = addDays(first, index);
    const cell = parseDateKey(cellKey);
    return { dateKey: cellKey, day: cell.day, out: cell.monthIndex !== monthIndex };
  });
}

/** Formats a time zone offset such as `GMT+5:30` as it is on the given date. */
export function formatLocalGmtOffset(dateKey: string, useUtc: boolean): string {
  if (useUtc) return "GMT";
  const { year, monthIndex, day } = parseDateKey(dateKey);
  const offsetMinutes = -new Date(year, monthIndex, day, 12).getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const hours = Math.floor(Math.abs(offsetMinutes) / 60);
  const minutes = Math.abs(offsetMinutes) % 60;
  const minutesLabel = minutes === 0 ? "" : `:${String(minutes).padStart(2, "0")}`;
  return `GMT${sign}${String(hours)}${minutesLabel}`;
}

/** Builds the columns of the Work Week (5) or Week (7) holding the selected date. */
export function buildPeriodCols(options: {
  readonly selectedDateKey: string;
  readonly todayDateKey: string;
  readonly count: 5 | 7;
}): Array<CalendarWeekCol> {
  const monday = mondayOf(options.selectedDateKey);
  return Array.from({ length: options.count }, (_, index) => {
    const dateKey = addDays(monday, index);
    const { weekday, day } = parseDateKey(dateKey);
    return {
      dateKey,
      label: `${SHORT_WEEKDAYS[weekday] ?? "Mon"} ${String(day)}`,
      today: dateKey === options.todayDateKey,
    };
  });
}
