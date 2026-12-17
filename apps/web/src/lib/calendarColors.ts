import type { CSSProperties } from "react";

import type { AccountSummary, CalendarEventItem, CalendarTone } from "./workspaceTypes.ts";

const CALENDAR_PALETTE = [
  "#007aff",
  "#e08a00",
  "#5856d6",
  "#16a34a",
  "#e11d48",
  "#0d9488",
  "#9333ea",
  "#0284c7",
] as const;

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

const AUXILIARY_SOURCE_NAMES = new Set([
  "other",
  "subscribed calendars",
  "subscribed",
  "birthdays",
  "holidays",
  "found in mail",
  "siri found in apps",
]);

function hashString(input: string): number {
  let hash = 5381;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 33) ^ input.charCodeAt(i);
  }
  return Math.abs(hash);
}

function fallbackColorForTone(tone: CalendarTone | undefined): string {
  if (tone === "personal") return "#e08a00";
  if (tone === "teams") return "#5856d6";
  return "#007aff";
}

/** Resolves a stable hex color for a calendar account ID, preferring its real provider color. */
export function resolveAccountCalendarColor(
  account: AccountSummary | undefined,
  accountId: string,
  fallbackTone?: CalendarTone,
): string {
  if (account?.color !== undefined && HEX_COLOR_RE.test(account.color.trim())) {
    return account.color.trim();
  }
  if (accountId === "calendar:work" || accountId === "calendar:personal") {
    return fallbackColorForTone(accountId === "calendar:personal" ? "personal" : "work");
  }
  if (accountId.startsWith("teams:")) return "#5856d6";
  if (accountId.length > 0) {
    return CALENDAR_PALETTE[hashString(accountId) % CALENDAR_PALETTE.length] ?? "#007aff";
  }
  return fallbackColorForTone(fallbackTone);
}

/** Resolves the display color for an event from its primary calendar account. */
export function resolveEventCalendarColor(
  ev: CalendarEventItem,
  accountsById: ReadonlyMap<string, AccountSummary>,
): string {
  const primaryId = ev.owningAccounts[0] ?? ev.accountId;
  return resolveAccountCalendarColor(accountsById.get(primaryId), primaryId, ev.calendarId);
}

/** Computes theme-adaptive background, border, and text styles from a calendar's hex color. */
export function calendarEventCardStyle(
  colorHex: string,
  state: { readonly past: boolean; readonly pending: boolean; readonly declined: boolean },
): CSSProperties {
  if (state.declined) {
    return {
      backgroundColor: "var(--ev-past-bg)",
      borderColor: "var(--ev-past-border)",
      color: "var(--ink-muted)",
    };
  }
  if (state.pending) {
    return {
      backgroundColor: "var(--sheet-canvas)",
      borderColor: `color-mix(in srgb, ${colorHex} 65%, transparent)`,
      color: "var(--ink)",
    };
  }
  const bgPct = state.past ? "10%" : "15%";
  const borderPct = state.past ? "30%" : "44%";
  return {
    backgroundColor: `color-mix(in srgb, ${colorHex} ${bgPct}, var(--sheet-canvas))`,
    borderColor: `color-mix(in srgb, ${colorHex} ${borderPct}, var(--sheet-canvas))`,
    color: "var(--ink)",
  };
}

/** One grouped account section in the calendar sidebar. */
export interface CalendarSidebarGroup {
  readonly id: string;
  readonly heading: string;
  readonly items: ReadonlyArray<AccountSummary>;
}

function normalizeSourceHeading(acc: AccountSummary): string {
  const raw = acc.label.trim() || acc.displayName.trim() || "Calendars";
  if (AUXILIARY_SOURCE_NAMES.has(raw.toLowerCase())) {
    return "Other";
  }
  return raw;
}

/** Groups real calendar accounts under clean headings, merging auxiliary holiday/birthday buckets. */
export function buildCalendarSidebarGroups(
  calAccounts: ReadonlyArray<AccountSummary>,
): Array<CalendarSidebarGroup> {
  const groups = new Map<string, Array<AccountSummary>>();
  for (const acc of calAccounts) {
    const heading = normalizeSourceHeading(acc);
    const list = groups.get(heading) ?? [];
    list.push(acc);
    groups.set(heading, list);
  }
  const entries = Array.from(groups.entries()).map(([heading, items]) => ({
    id: heading.toLowerCase(),
    heading,
    items,
  }));
  return entries.sort((a, b) => {
    if (a.heading === "Other" && b.heading !== "Other") return 1;
    if (b.heading === "Other" && a.heading !== "Other") return -1;
    return b.items.length - a.items.length || a.heading.localeCompare(b.heading);
  });
}

/** Recomputes side-by-side overlap columns for timed events on a single day. */
export function recomputeVisibleOverlapColumns(
  dayEvents: ReadonlyArray<CalendarEventItem>,
): Array<CalendarEventItem> {
  const sorted = [...dayEvents].sort(
    (a, b) => a.startHour - b.startHour || b.durationMinutes - a.durationMinutes,
  );
  const clusters: Array<Array<CalendarEventItem>> = [];
  let current: Array<CalendarEventItem> = [];
  let clusterEnd = -1;
  for (const ev of sorted) {
    const end = ev.startHour + ev.durationMinutes / 60;
    if (current.length > 0 && ev.startHour < clusterEnd) {
      current.push(ev);
      clusterEnd = Math.max(clusterEnd, end);
    } else {
      if (current.length > 0) clusters.push(current);
      current = [ev];
      clusterEnd = end;
    }
  }
  if (current.length > 0) clusters.push(current);

  const out: Array<CalendarEventItem> = [];
  for (const cluster of clusters) {
    const colEnds: Array<number> = [];
    const assigned: Array<{ readonly ev: CalendarEventItem; readonly col: number }> = [];
    for (const ev of cluster) {
      let col = colEnds.findIndex((end) => end <= ev.startHour);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(ev.startHour + ev.durationMinutes / 60);
      } else {
        colEnds[col] = ev.startHour + ev.durationMinutes / 60;
      }
      assigned.push({ ev, col });
    }
    const cols = Math.max(1, colEnds.length);
    for (const entry of assigned) {
      out.push({
        ...entry.ev,
        conflictColumn: entry.col,
        conflictColumns: cols,
      });
    }
  }
  return out;
}

/** Partitions calendar events across visible period date keys into all-day vs timed buckets. */
export function partitionPeriodEvents(
  events: ReadonlyArray<CalendarEventItem>,
  colDateKeys: ReadonlySet<string>,
) {
  const allDayByDate = new Map<string, Array<CalendarEventItem>>();
  const timedByDate = new Map<string, Array<CalendarEventItem>>();
  let hasAllDay = false;
  let minEvHour = 8;
  let maxEvHour = 17;

  for (const ev of events) {
    if (!colDateKeys.has(ev.dateKey)) continue;
    if (ev.isAllDay) {
      hasAllDay = true;
      const list = allDayByDate.get(ev.dateKey) ?? [];
      list.push(ev);
      allDayByDate.set(ev.dateKey, list);
    } else {
      minEvHour = Math.min(minEvHour, Math.floor(ev.startHour));
      maxEvHour = Math.max(maxEvHour, Math.ceil(ev.startHour + ev.durationMinutes / 60));
      const list = timedByDate.get(ev.dateKey) ?? [];
      list.push(ev);
      timedByDate.set(ev.dateKey, list);
    }
  }

  return {
    allDayByDate,
    timedByDate,
    hasAllDay,
    startHour: Math.max(0, Math.min(8, minEvHour)),
    endHour: Math.min(23, Math.max(17, maxEvHour)),
  };
}
