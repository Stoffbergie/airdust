// @effect-diagnostics globalDate:off
import { foldText, matchesEveryTerm } from "./searchText.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Formats a timestamp into a human-friendly local recency label (`HH:MM`, `Yesterday HH:MM`, `18
 * Nov`).
 */
export function formatSearchRecencyTime(ts: number, nowMs = Date.now()): string {
  const date = new Date(ts);
  const now = new Date(nowMs);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return `${hh}:${mm}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) return `Yesterday ${hh}:${mm}`;
  const day = String(date.getDate());
  const month = MONTHS[date.getMonth()] ?? "";
  if (date.getFullYear() === now.getFullYear()) return `${day} ${month}`;
  return `${day} ${month} ${String(date.getFullYear())}`;
}

const SEPTEMBER = 8;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Formats when an event starts, including its date and leaving out the time for all-day events. */
export function formatEventStart(
  startAt: number,
  isAllDay: boolean,
  nowMs: number,
  useUtc = false,
): string {
  const offsetMs = useUtc ? 0 : new Date(startAt).getTimezoneOffset() * 60_000;
  const start = new Date(startAt - offsetMs);
  const now = new Date(nowMs);
  const year = start.getUTCFullYear();
  const isThisYear = year === (useUtc ? now.getUTCFullYear() : now.getFullYear());
  const weekday = WEEKDAYS[start.getUTCDay()] ?? "";
  const monthIndex = start.getUTCMonth();
  const month = monthIndex === SEPTEMBER ? "Sept" : (MONTHS[monthIndex] ?? "");
  const date = `${String(start.getUTCDate())} ${month}`;
  const day = isThisYear ? `${weekday} ${date}` : `${weekday}, ${date} ${String(year)}`;
  return isAllDay ? day : `${day}, ${start.toISOString().slice(11, 16)}`;
}

/** Combines relevance with how close the hit is to now, in the past or in the future. */
export function scoreSearchHit(args: {
  readonly rankIndex: number;
  readonly bm25?: number | undefined;
  readonly createdAt: number;
  readonly nowMs: number;
  readonly foldedTerms: ReadonlyArray<string>;
  readonly title: string;
  readonly sender: string;
}): number {
  const daysAway = Math.abs(args.nowMs - args.createdAt) / 86_400_000;
  const recencyBoost = 0.1 / (1 + daysAway / 5);
  const base =
    0.1 +
    1 / (60 + args.rankIndex) +
    (args.bm25 !== undefined ? Math.min(0.02, Math.abs(args.bm25) * 0.005) : 0);
  const titleMatch = matchesEveryTerm(foldText(args.title), args.foldedTerms) ? 0.05 : 0;
  const senderMatch = matchesEveryTerm(foldText(args.sender), args.foldedTerms) ? 0.03 : 0;
  return base + recencyBoost + titleMatch + senderMatch;
}
