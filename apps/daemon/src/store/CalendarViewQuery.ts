// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, CalendarTone } from "@airdust/contracts";
import { isSameOccurrence } from "@airdust/shared/calendarLayout";
import { findVideoCallUrl } from "@airdust/shared/calendarLinks";

import { querySourceConfigs } from "./AgentDraftQueries.ts";
import { queryCalendarEvent, queryCalendarEvents } from "./CalendarQueries.ts";
import { sqlAll } from "./queryRows.ts";

interface CalendarViewContext {
  readonly mode: "live" | "local-fixtures";
  readonly nowMs: number;
}

const CALENDAR_TONES = ["work", "personal", "teams"] as const satisfies ReadonlyArray<CalendarTone>;

function readCalendarVisibility(db: DatabaseSync, mode: CalendarViewContext["mode"]) {
  const calendars = sqlAll<{ readonly id: string; readonly enabled: number }>(
    db,
    `SELECT id, enabled FROM accounts WHERE source = 'calendar'`,
  );
  const disabledAccounts = sqlAll<{ readonly id: string }>(
    db,
    `SELECT id FROM accounts WHERE enabled != 1`,
  );
  const enabledIds = calendars.filter((calendar) => calendar.enabled === 1).map(({ id }) => id);
  const disabledIds = new Set(disabledAccounts.map(({ id }) => id));
  const enabledTones = querySourceConfigs(db).calendar.cals;
  return {
    enabledTones: CALENDAR_TONES.filter((tone) => enabledTones[tone]),
    enabledAccountIds: mode === "live" && calendars.length > 0 ? new Set(enabledIds) : undefined,
    disabledAccountIds: disabledIds,
  };
}

function isCalendarAccountEnabled(
  event: CalendarEventView,
  visibility: ReturnType<typeof readCalendarVisibility>,
): boolean {
  if (visibility.disabledAccountIds.has(event.accountId)) return false;
  if (visibility.enabledAccountIds !== undefined) {
    return visibility.enabledAccountIds.has(event.accountId);
  }
  return true;
}

/** Reads the events of every calendar that is turned on. */
export function queryVisibleCalendarEvents(
  db: DatabaseSync,
  options: CalendarViewContext & { readonly rangeStartMs: number; readonly rangeEndMs: number },
): Array<CalendarEventView> {
  const visibility = readCalendarVisibility(db, options.mode);
  return queryCalendarEvents(db, {
    rangeStartMs: options.rangeStartMs,
    rangeEndMs: options.rangeEndMs,
    nowMs: options.nowMs,
    useUtc: options.mode === "local-fixtures",
    enabledTones: visibility.enabledTones,
    enabledAccountIds: visibility.enabledAccountIds,
    disabledAccountIds: visibility.disabledAccountIds,
  });
}

/** The stretch of time covered by `dayCount` days from `fromDateKey` (`YYYY-MM-DD`). */
export function resolveDayWindow(options: {
  readonly fromDateKey: string;
  readonly dayCount: number;
  readonly useUtc: boolean;
}): { readonly fromMs: number; readonly toMs: number } {
  const [year = Number.NaN, month = Number.NaN, day = Number.NaN] = options.fromDateKey
    .split("-")
    .map(Number);
  const midnight = (dayNumber: number) =>
    options.useUtc
      ? Date.UTC(year, month - 1, dayNumber)
      : new Date(year, month - 1, dayNumber).getTime();
  const fromMs = midnight(day);
  const toMs = midnight(day + options.dayCount);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
    throw new Error("fromDateKey must be a date such as 2026-12-22");
  }
  return { fromMs, toMs };
}

/** Reads one whole event, with its overlaps, whatever its date. */
export function queryCalendarEventById(
  db: DatabaseSync,
  options: CalendarViewContext & { readonly eventId: string },
): CalendarEventView | undefined {
  const useUtc = options.mode === "local-fixtures";
  const event = queryCalendarEvent(db, { id: options.eventId, nowMs: options.nowMs, useUtc });
  if (event === undefined) return undefined;
  const visibility = readCalendarVisibility(db, options.mode);
  if (!isCalendarAccountEnabled(event, visibility)) return undefined;
  const sameDays = queryVisibleCalendarEvents(db, {
    mode: options.mode,
    nowMs: options.nowMs,
    rangeStartMs: event.startAt,
    rangeEndMs: Math.max(event.startAt + 1, event.endAt),
  });
  const shown = sameDays.filter((candidate) => isSameOccurrence(candidate, event));
  const copy = shown.find((day) => !day.isCancelled);
  const overlapping = shown.find((day) => day.overlapSummary !== undefined);
  const ownCall = findVideoCallUrl(event);
  const copyUrl =
    ownCall !== undefined &&
    findVideoCallUrl({ joinUrl: copy?.joinUrl, description: "", isCancelled: false }) !== undefined
      ? undefined
      : copy?.joinUrl;
  const fallbackCall = ownCall !== undefined ? undefined : copy && findVideoCallUrl(copy);
  return {
    ...event,
    joinUrl: event.joinUrl ?? fallbackCall ?? copyUrl,
    overlapSummary: event.isCancelled ? undefined : overlapping?.overlapSummary,
  };
}
