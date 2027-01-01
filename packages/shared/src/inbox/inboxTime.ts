// @effect-diagnostics globalDate:off
const DAY_MS = 86_400_000;
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_NAMES = [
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

/** Epoch time of `hour` o'clock on the day `dayOffset` days after the one containing `ts`. */
export function timeOnDay(
  ts: number,
  at: { readonly dayOffset?: number; readonly hour?: number },
  useUtc = false,
): number {
  const d = new Date(ts);
  const { dayOffset = 0, hour = 0 } = at;
  return useUtc
    ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + dayOffset, hour)
    : new Date(d.getFullYear(), d.getMonth(), d.getDate() + dayOffset, hour).getTime();
}

/** Formats a time as `HH:MM`. */
export function formatClock(ts: number, useUtc = false): string {
  const d = new Date(ts);
  const hours = useUtc ? d.getUTCHours() : d.getHours();
  const minutes = useUtc ? d.getUTCMinutes() : d.getMinutes();
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * Names a day relative to now: `Yesterday`, `Today`, `Tomorrow`, `Thu 8 Jan`, or `Thu 8 Jan 2026`
 * in another year.
 */
export function formatDayLabel(ts: number, nowMs: number, useUtc = false): string {
  const dayDistance = Math.round(
    (timeOnDay(ts, {}, useUtc) - timeOnDay(nowMs, {}, useUtc)) / DAY_MS,
  );
  if (dayDistance === 0) return "Today";
  if (dayDistance === -1) return "Yesterday";
  if (dayDistance === 1) return "Tomorrow";
  const d = new Date(ts);
  const now = new Date(nowMs);
  const year = useUtc ? d.getUTCFullYear() : d.getFullYear();
  const isThisYear = year === (useUtc ? now.getUTCFullYear() : now.getFullYear());
  const dayName = DAY_NAMES[useUtc ? d.getUTCDay() : d.getDay()] ?? "Mon";
  const monthName = MONTH_NAMES[useUtc ? d.getUTCMonth() : d.getMonth()] ?? "Jan";
  const label = `${dayName} ${String(useUtc ? d.getUTCDate() : d.getDate())} ${monthName}`;
  return isThisYear ? label : `${label} ${String(year)}`;
}
