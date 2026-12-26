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

/** Resolves the display color for an event from its first visible owning calendar account. */
export function resolveEventCalendarColor(
  ev: Pick<CalendarEventItem, "accountId" | "calendarId" | "owningAccounts">,
  accountsById: ReadonlyMap<string, AccountSummary>,
  hiddenAccountIds?: ReadonlySet<string>,
): string {
  const visibleOwner =
    hiddenAccountIds !== undefined
      ? ev.owningAccounts.find((id) => !hiddenAccountIds.has(id))
      : undefined;
  const primaryId = visibleOwner ?? ev.owningAccounts[0] ?? ev.accountId;
  return resolveAccountCalendarColor(accountsById.get(primaryId), primaryId, ev.calendarId);
}

/** The calendars of the person, and which of them are switched off. */
export interface ShownCalendars {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly hiddenAccountIds: ReadonlySet<string>;
}

/** Finds the colour an event has in the calendar, for a place that shows only a few events. */
export function findEventColor(
  event: Parameters<typeof resolveEventCalendarColor>[0],
  { accounts, hiddenAccountIds }: ShownCalendars,
): string {
  const accountsById = new Map(accounts.map((account) => [account.id, account]));
  return resolveEventCalendarColor(event, accountsById, hiddenAccountIds);
}

/** Whether an event may or may not happen for the reader: unanswered, or answered with maybe. */
export function isTentative(ev: CalendarEventItem): boolean {
  return !ev.isCancelled && (ev.rsvpStatus === "pending" || ev.rsvpStatus === "maybe");
}

/** Computes theme-adaptive background, border, and text styles from a calendar's hex color. */
export function calendarEventCardStyle(
  colorHex: string,
  state: { readonly past: boolean; readonly pending: boolean; readonly attended: boolean },
): CSSProperties {
  if (!state.attended) {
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

/** Returns border/opacity classes for all-day event chips reflecting RSVP state. */
export function allDayChipClass(attended: boolean, isPending: boolean): string {
  if (!attended) return "border line-through opacity-55";
  if (isPending) return "border-[1.5px] border-dashed";
  return "border";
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
