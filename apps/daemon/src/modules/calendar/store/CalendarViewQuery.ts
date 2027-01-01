// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, CalendarTone } from "@airdust/contracts";
import { isSameOccurrence } from "@airdust/shared/calendar/calendarLayout";
import { findVideoCallUrl } from "@airdust/shared/calendar/calendarLinks";

import { sqlAll } from "../../../store/queryRows.ts";
import { querySourceConfigs } from "../../agents/store/drafts/AgentDraftQueries.ts";
import { queryCalendarEvent, queryCalendarEvents } from "./CalendarQueries.ts";

export interface CalendarViewContext {
  readonly mode: "live" | "local-fixtures";
  readonly nowMs: number;
}

const CALENDAR_TONES = ["work", "personal", "teams"] as const satisfies ReadonlyArray<CalendarTone>;

function readCalendarVisibility(db: DatabaseSync, mode: CalendarViewContext["mode"]) {
  const calendarConfig = querySourceConfigs(db).calendar;
  const accounts = sqlAll<{
    readonly id: string;
    readonly source: string;
    readonly enabled: number;
  }>(db, `SELECT id, source, enabled FROM accounts WHERE source IN ('calendar', 'teams')`);
  const isFixture = mode === "local-fixtures";
  const hasCalendars = accounts.some((account) => account.source === "calendar");
  const enabledIds = accounts
    .filter((account) => account.enabled === 1 || (isFixture && account.source === "teams"))
    .map(({ id }) => id);
  const disabledIds = sqlAll<{ readonly id: string; readonly source: string }>(
    db,
    `SELECT id, source FROM accounts WHERE enabled != 1`,
  )
    .filter((account) => !(isFixture && account.source === "teams"))
    .map(({ id }) => id);
  return {
    isOff: calendarConfig.isOff === true,
    isFixture,
    enabledTones: calendarConfig.cals,
    enabledAccountIds: hasCalendars ? new Set(enabledIds) : undefined,
    disabledAccountIds: new Set(disabledIds),
  };
}

/** Reads the events of every calendar that is turned on. */
export function queryVisibleCalendarEvents(
  db: DatabaseSync,
  options: CalendarViewContext & { readonly rangeStartMs: number; readonly rangeEndMs: number },
): Array<CalendarEventView> {
  const { isOff, isFixture, enabledTones, enabledAccountIds, disabledAccountIds } =
    readCalendarVisibility(db, options.mode);
  if (isOff) return [];
  return queryCalendarEvents(db, {
    rangeStartMs: options.rangeStartMs,
    rangeEndMs: options.rangeEndMs,
    nowMs: options.nowMs,
    useUtc: isFixture,
    enabledTones: isFixture ? CALENDAR_TONES.filter((tone) => enabledTones[tone]) : undefined,
    enabledAccountIds,
    disabledAccountIds,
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

function isEventVisible(
  event: CalendarEventView,
  visibility: ReturnType<typeof readCalendarVisibility>,
): boolean {
  if (visibility.disabledAccountIds.has(event.accountId)) return false;
  if (
    visibility.enabledAccountIds !== undefined &&
    !visibility.enabledAccountIds.has(event.accountId)
  ) {
    return false;
  }
  return !visibility.isFixture || visibility.enabledTones[event.calendarId];
}

/** Reads one whole event, with its overlaps, whatever its date. */
export function queryCalendarEventById(
  db: DatabaseSync,
  options: CalendarViewContext & { readonly eventId: string },
): CalendarEventView | undefined {
  const visibility = readCalendarVisibility(db, options.mode);
  if (visibility.isOff) return undefined;
  const event = queryCalendarEvent(db, {
    id: options.eventId,
    nowMs: options.nowMs,
    useUtc: visibility.isFixture,
  });
  if (event === undefined || !isEventVisible(event, visibility)) return undefined;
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
