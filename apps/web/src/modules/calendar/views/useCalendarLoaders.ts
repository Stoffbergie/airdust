import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { CalendarEventView } from "@airdust/contracts";

import { keepUnchanged } from "../../../ui/behaviour/keepUnchanged.ts";
import type { useWorkspaceUiState } from "../../../workspace/useWorkspaceUiState.ts";
import type { CalendarEventItem, CalendarViewMode } from "../../../workspace/workspaceTypes.ts";
import { hasUnreadChanges, showMonthReadAt, useMovedEvent } from "../event/eventChanges.ts";
import { addMonths, buildMonthCells, toDateKey, toWorkday } from "../times/calendarDates.ts";

const MAX_CACHED_MONTHS = 12;

interface LoadedMonth {
  readonly revision: number;
  /** Loaded before it was on screen. */
  readonly isAhead: boolean;
  readonly askedAtMs: number;
  readonly events: ReadonlyArray<CalendarEventView>;
}

type MonthEvents = ReadonlyMap<string, LoadedMonth>;

/**
 * Keeps the newest answer for a month. One loaded ahead can come late, so it replaces older ones
 * only.
 */
function rememberMonth(cache: MonthEvents, monthKey: string, month: LoadedMonth): MonthEvents {
  const knownRevision = cache.get(monthKey)?.revision ?? -1;
  const isKept = month.isAhead ? knownRevision < month.revision : knownRevision <= month.revision;
  if (!isKept) return cache;
  const events = keepUnchanged(cache.get(monthKey)?.events, month.events);
  const kept = [...cache].filter(([key]) => key !== monthKey).slice(1 - MAX_CACHED_MONTHS);
  return new Map([...kept, [monthKey, { ...month, events }]]);
}

/** Loads the events of a month. Returns a function that ignores a failure that is still to come. */
function loadMonth(
  days: {
    readonly fromDateKey: string;
    readonly dayCount: number;
    /** The month is not on screen yet, so the daemon keeps following the one that is. */
    readonly isAhead?: boolean;
  },
  onLoaded: (month: Pick<LoadedMonth, "events" | "askedAtMs">) => void,
  onFailed?: () => void,
): () => void {
  let isCurrent = true;
  const askedAtMs = performance.now();
  void callDaemonRpc<ReadonlyArray<CalendarEventView>>("calendar.listDays", days)
    .then((events) => onLoaded({ events, askedAtMs }))
    .catch(() => {
      if (isCurrent) onFailed?.();
    });
  return () => {
    isCurrent = false;
  };
}

/** The days on screen around the month of a date, in the form the daemon takes. */
function toMonthDays(dateKey: string) {
  const cells = buildMonthCells(dateKey);
  return { fromDateKey: cells[0]?.dateKey ?? dateKey, dayCount: cells.length };
}

/**
 * Loads the events around the month of a date, then the months next to it. A month seen or loaded
 * before shows at once and is refreshed. The month of today is loaded and kept current before the
 * calendar is opened, so the calendar never opens empty.
 */
function useCalendarMonthEvents(options: {
  readonly active: boolean;
  readonly isTodayKnown: boolean;
  readonly dateKey: string;
  readonly revision: number;
}) {
  const { active, isTodayKnown, revision } = options;
  const [cache, setCache] = useState<MonthEvents>(new Map());
  const newest = useRef<MonthEvents>(cache);
  const remember = useEffectEvent((monthKey: string, loaded: LoadedMonth) => {
    const before = newest.current;
    newest.current = rememberMonth(before, monthKey, loaded);
    const hasChanged = newest.current.get(monthKey)?.events !== before.get(monthKey)?.events;
    if (hasChanged || hasUnreadChanges()) setCache(newest.current);
  });
  const { fromDateKey, dayCount } = toMonthDays(options.dateKey);
  const [failedMonth, setFailedMonth] = useState<string>();
  const month = cache.get(fromDateKey);
  const askedAtMs = month?.askedAtMs ?? -1;
  useLayoutEffect(() => showMonthReadAt(askedAtMs), [askedAtMs]);
  const isPreload = isTodayKnown && !active;
  const missingNeighbour = [1, -1]
    .map((months) => toMonthDays(addMonths(options.dateKey, months)).fromDateKey)
    .find((monthKey) => !cache.has(monthKey));
  const neighbourToLoad = month === undefined ? undefined : missingNeighbour;

  useEffect(() => {
    if (!active && !isPreload) return;
    return loadMonth(
      { fromDateKey, dayCount, isAhead: isPreload },
      (loaded) => {
        remember(fromDateKey, { revision, isAhead: isPreload, ...loaded });
        setFailedMonth((failed) => (failed === fromDateKey ? undefined : failed));
      },
      () => setFailedMonth(active ? fromDateKey : undefined),
    );
  }, [active, isPreload, fromDateKey, dayCount, revision]);

  useEffect(() => {
    if (!active) return;
    return () => setFailedMonth(undefined);
  }, [active]);

  useEffect(() => {
    if (!active || neighbourToLoad === undefined) return;
    return loadMonth({ fromDateKey: neighbourToLoad, dayCount, isAhead: true }, (loaded) =>
      remember(neighbourToLoad, { revision, isAhead: true, ...loaded }),
    );
  }, [active, neighbourToLoad, dayCount, revision]);

  return {
    calendarEvents: month?.events ?? [],
    hasCalendarFailed: failedMonth === fromDateKey && (month?.events.length ?? 0) === 0,
  };
}

/** Keeps the opened event current. `undefined` while loading, `null` once it no longer exists. */
function useOpenedCalendarEvent(options: {
  readonly active: boolean;
  readonly eventId: string;
  readonly revision: number;
}): CalendarEventItem | null | undefined {
  const { active, eventId, revision } = options;
  const [loaded, setLoaded] = useState<{
    readonly eventId: string;
    readonly revision: number;
    readonly askedAtMs: number;
    readonly event: CalendarEventView | null;
  }>({ eventId: "", revision: -1, askedAtMs: -1, event: null });

  useEffect(() => {
    if (!active || eventId.length === 0) return;
    let current = true;
    const askedAtMs = performance.now();
    void callDaemonRpc<CalendarEventView | null>("calendar.getEvent", { eventId })
      .then((event) => {
        if (current) setLoaded({ eventId, revision, askedAtMs, event });
      })
      .catch(() => {
        void 0;
      });
    return () => {
      current = false;
    };
  }, [active, eventId, revision]);

  return useMovedEvent(loaded.eventId === eventId ? loaded.event : undefined, loaded.askedAtMs);
}

/**
 * The dates, view, events and opened event the calendar shows. A work week makes way for the whole
 * week while a day in the weekend is selected.
 */
export function useCalendarData(
  ui: ReturnType<typeof useWorkspaceUiState>,
  daemon: { readonly nowMs: number; readonly daemonMode: "live" | "local-fixtures" },
  revision: number,
  isTodayKnown: boolean,
) {
  const todayDateKey = toDateKey(daemon.nowMs, daemon.daemonMode === "local-fixtures");
  const selectedDateKey = ui.selectedDateKey ?? todayDateKey;
  const workday = toWorkday(selectedDateKey);
  const isWeekend = workday !== selectedDateKey;
  const setCalendarViewMode = (mode: CalendarViewMode) => {
    if (mode === "work-week" && isWeekend) ui.setSelectedDateKey(workday);
    ui.setCalendarViewMode(mode);
  };
  const { calendarEvents, hasCalendarFailed } = useCalendarMonthEvents({
    active: ui.section === "calendar",
    isTodayKnown,
    dateKey: selectedDateKey,
    revision,
  });
  const openedCalendarEvent = useOpenedCalendarEvent({
    active: ui.activeModal === "calendar-event",
    eventId: ui.selectedEventId,
    revision,
  });
  return {
    todayDateKey,
    selectedDateKey,
    calendarViewMode:
      ui.calendarViewMode === "work-week" && isWeekend ? ("week" as const) : ui.calendarViewMode,
    setCalendarViewMode,
    calendarEvents,
    hasCalendarFailed,
    openedCalendarEvent,
  };
}
