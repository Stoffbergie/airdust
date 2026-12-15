const CLOCK_FMT = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const WEEKDAY_FMT = new Intl.DateTimeFormat("en-US", { weekday: "long" });
const LONG_DAY_FMT = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
});
const FULL_FMT = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const DAY_KEY_FMT = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const DAY_MILLIS = 86_400_000;

/** Stable local-day key for grouping timestamps by calendar day. */
export function dayKey(iso: string): string {
  const millis = Date.parse(iso);
  return Number.isFinite(millis) ? DAY_KEY_FMT.format(millis) : "";
}

/** Clock time such as `2:01 PM`, for rows that already sit under a day line. */
export function formatClock(iso: string): string {
  const millis = Date.parse(iso);
  return Number.isFinite(millis) ? CLOCK_FMT.format(millis) : "";
}

/** Compact clock time without AM/PM such as `2:01`, for narrow hover gutters. */
export function formatShortClock(iso: string): string {
  const millis = Date.parse(iso);
  if (!Number.isFinite(millis)) return "";
  return CLOCK_FMT.formatToParts(millis)
    .filter((part) => part.type === "hour" || part.type === "minute" || part.type === "literal")
    .map((part) => part.value)
    .join("")
    .trim();
}

/** Full date and time for tooltips on short times. */
export function formatExact(iso: string): string {
  const millis = Date.parse(iso);
  return Number.isFinite(millis) ? FULL_FMT.format(millis) : "";
}

/** Day line wording: `Today`, `Yesterday`, `Tomorrow`, a weekday within the week, else the full day. */
export function formatDayLine(iso: string, nowMillis: number): string {
  const millis = Date.parse(iso);
  if (!Number.isFinite(millis)) return "";
  const key = DAY_KEY_FMT.format(millis);
  if (key === DAY_KEY_FMT.format(nowMillis)) return "Today";
  if (key === DAY_KEY_FMT.format(nowMillis - DAY_MILLIS)) return "Yesterday";
  if (key === DAY_KEY_FMT.format(nowMillis + DAY_MILLIS)) return "Tomorrow";
  if (Math.abs(nowMillis - millis) < 6 * DAY_MILLIS) return WEEKDAY_FMT.format(millis);
  return LONG_DAY_FMT.format(millis);
}

/**
 * How soon something starts, in words a person acts on: `Now`, `In 20 min`, or null when it is not
 * close.
 */
export function formatStartsSoon(
  startIso: string,
  endIso: string,
  nowMillis: number,
): string | null {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (nowMillis >= start && nowMillis < end) return "Now";
  const minutes = Math.ceil((start - nowMillis) / 60_000);
  if (minutes > 0 && minutes <= 60) return `In ${minutes} min`;
  return null;
}

/** Meeting length in words: `30 min`, `1 hr`, `1 hr 30 min`. */
export function formatDuration(startIso: string, endIso: string): string {
  const minutes = Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 0) return "";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  if (rest === 0) return `${hours} hr`;
  return `${hours} hr ${rest} min`;
}
