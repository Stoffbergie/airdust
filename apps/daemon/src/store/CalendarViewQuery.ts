// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, CalendarTone } from "@airdust/contracts";
import { isSameOccurrence } from "@airdust/shared/calendarLayout";

import { queryAccounts, querySourceConfigs } from "./AgentDraftQueries.ts";
import { queryCalendarEvent, queryCalendarEvents } from "./CalendarQueries.ts";

interface CalendarViewContext {
  readonly mode: "live" | "local-fixtures";
  readonly nowMs: number;
}

const CALENDAR_TONES = ["work", "personal", "teams"] as const satisfies ReadonlyArray<CalendarTone>;

/** Reads the events of every calendar that is turned on. */
export function queryVisibleCalendarEvents(
  db: DatabaseSync,
  options: CalendarViewContext & { readonly rangeStartMs: number; readonly rangeEndMs: number },
): Array<CalendarEventView> {
  const calendars = queryAccounts(db).filter((account) => account.source === "calendar");
  const enabledIds = calendars
    .filter((calendar) => calendar.enabled)
    .map((calendar) => calendar.id);
  const enabledTones = querySourceConfigs(db).calendar.cals;
  return queryCalendarEvents(db, {
    rangeStartMs: options.rangeStartMs,
    rangeEndMs: options.rangeEndMs,
    nowMs: options.nowMs,
    useUtc: options.mode === "local-fixtures",
    enabledTones: CALENDAR_TONES.filter((tone) => enabledTones[tone]),
    enabledAccountIds:
      options.mode === "live" && calendars.length > 0 ? new Set(enabledIds) : undefined,
  });
}

/** Reads the events of `dayCount` days from `fromDateKey` (`YYYY-MM-DD`). */
export function queryCalendarDays(
  db: DatabaseSync,
  options: CalendarViewContext & { readonly fromDateKey: string; readonly dayCount: number },
): Array<CalendarEventView> {
  const [year = Number.NaN, month = Number.NaN, day = Number.NaN] = options.fromDateKey
    .split("-")
    .map(Number);
  const midnight = (dayNumber: number) =>
    options.mode === "local-fixtures"
      ? Date.UTC(year, month - 1, dayNumber)
      : new Date(year, month - 1, dayNumber).getTime();
  const rangeStartMs = midnight(day);
  const rangeEndMs = midnight(day + options.dayCount);
  if (!Number.isFinite(rangeStartMs) || !Number.isFinite(rangeEndMs)) {
    throw new Error("fromDateKey must be a date such as 2026-12-22");
  }
  return queryVisibleCalendarEvents(db, {
    mode: options.mode,
    nowMs: options.nowMs,
    rangeStartMs,
    rangeEndMs,
  });
}

/** Reads one whole event, with its overlaps, whatever its date. */
export function queryCalendarEventById(
  db: DatabaseSync,
  options: CalendarViewContext & { readonly eventId: string },
): CalendarEventView | undefined {
  const useUtc = options.mode === "local-fixtures";
  const event = queryCalendarEvent(db, { id: options.eventId, nowMs: options.nowMs, useUtc });
  if (event === undefined) return undefined;
  const sameDays = queryVisibleCalendarEvents(db, {
    mode: options.mode,
    nowMs: options.nowMs,
    rangeStartMs: event.startAt,
    rangeEndMs: Math.max(event.startAt + 1, event.endAt),
  });
  const shown = sameDays.filter((candidate) => isSameOccurrence(candidate, event));
  return {
    ...event,
    joinUrl: event.joinUrl ?? shown[0]?.joinUrl,
    overlapSummary: shown.find((day) => day.overlapSummary !== undefined)?.overlapSummary,
  };
}
