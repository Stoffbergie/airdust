const TIME_FMT = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const WEEKDAY_FMT = new Intl.DateTimeFormat("en-US", { weekday: "short" });
const MONTH_DAY_FMT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const YMD_FMT = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Formats an ISO timestamp into a compact relative or clock label for lists. */
export function formatCompactTimestamp(iso: string, nowMillis: number): string {
  const millis = Date.parse(iso);
  if (!Number.isFinite(millis)) return "";
  const diffSeconds = Math.floor((nowMillis - millis) / 1000);
  if (diffSeconds < 60 && diffSeconds >= -60) return "now";
  if (YMD_FMT.format(millis) === YMD_FMT.format(nowMillis)) {
    return TIME_FMT.format(millis);
  }
  const diffDays = Math.floor((nowMillis - millis) / 86_400_000);
  if (diffDays >= 0 && diffDays < 7) {
    return WEEKDAY_FMT.format(millis);
  }
  return MONTH_DAY_FMT.format(millis);
}

/** Formats a meeting time range such as `10:00 AM - 10:30 AM`. */
export function formatMeetingRange(startIso: string, endIso: string): string {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "";
  return `${TIME_FMT.format(start)} - ${TIME_FMT.format(end)}`;
}

/** Formats a day label like `Today`, `Tomorrow`, or `Wed, Dec 16`. */
export function formatDayHeading(iso: string, nowMillis: number): string {
  const millis = Date.parse(iso);
  if (!Number.isFinite(millis)) return "";
  const targetDay = YMD_FMT.format(millis);
  if (targetDay === YMD_FMT.format(nowMillis)) return "Today";
  if (targetDay === YMD_FMT.format(nowMillis + 86_400_000)) return "Tomorrow";
  return `${WEEKDAY_FMT.format(millis)}, ${MONTH_DAY_FMT.format(millis)}`;
}
