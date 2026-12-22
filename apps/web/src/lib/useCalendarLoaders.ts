import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { CalendarEventView } from "@airdust/contracts";

import { buildMonthCells, toDateKey, toWorkday } from "./calendarDates.ts";
import type { useWorkspaceUiState } from "./useWorkspaceUiState.ts";
import type { CalendarViewMode } from "./workspaceTypes.ts";

const MAX_CACHED_MONTHS = 12;

interface LoadedMonth {
  readonly revision: number;
  readonly events: ReadonlyArray<CalendarEventView>;
}

type MonthEvents = ReadonlyMap<string, LoadedMonth>;

function rememberMonth(cache: MonthEvents, monthKey: string, month: LoadedMonth): MonthEvents {
  const kept = [...cache].filter(([key]) => key !== monthKey).slice(1 - MAX_CACHED_MONTHS);
  return new Map([...kept, [monthKey, month]]);
}

/** Loads the events around the month of a date. A month seen before shows at once and is refreshed. */
function useCalendarMonthEvents(options: {
  readonly active: boolean;
  readonly dateKey: string;
  readonly revision: number;
}): ReadonlyArray<CalendarEventView> {
  const { active, revision } = options;
  const [cache, setCache] = useState<MonthEvents>(new Map());
  const cells = buildMonthCells(options.dateKey);
  const fromDateKey = cells[0]?.dateKey ?? options.dateKey;
  const dayCount = cells.length;

  useEffect(() => {
    if (!active) return;
    let current = true;
    void callDaemonRpc<ReadonlyArray<CalendarEventView>>("calendar.listDays", {
      fromDateKey,
      dayCount,
    })
      .then((events) => {
        if (current) setCache((prev) => rememberMonth(prev, fromDateKey, { revision, events }));
      })
      .catch(() => {
        void 0;
      });
    return () => {
      current = false;
    };
  }, [active, fromDateKey, dayCount, revision]);

  return cache.get(fromDateKey)?.events ?? [];
}

/** Keeps the opened event current. `undefined` while loading, `null` once it no longer exists. */
function useOpenedCalendarEvent(options: {
  readonly active: boolean;
  readonly eventId: string;
  readonly revision: number;
}): CalendarEventView | null | undefined {
  const { active, eventId, revision } = options;
  const [loaded, setLoaded] = useState<{
    readonly eventId: string;
    readonly revision: number;
    readonly event: CalendarEventView | null;
  }>({ eventId: "", revision: -1, event: null });

  useEffect(() => {
    if (!active || eventId.length === 0) return;
    let current = true;
    void callDaemonRpc<CalendarEventView | null>("calendar.getEvent", { eventId })
      .then((event) => {
        if (current) setLoaded({ eventId, revision, event });
      })
      .catch(() => {
        void 0;
      });
    return () => {
      current = false;
    };
  }, [active, eventId, revision]);

  return loaded.eventId === eventId ? loaded.event : undefined;
}

/**
 * The dates, view, events and opened event the calendar shows. A work week makes way for the whole
 * week while a day in the weekend is selected.
 */
export function useCalendarData(
  ui: ReturnType<typeof useWorkspaceUiState>,
  daemon: { readonly nowMs: number; readonly daemonMode: "live" | "local-fixtures" },
  revision: number,
) {
  const todayDateKey = toDateKey(daemon.nowMs, daemon.daemonMode === "local-fixtures");
  const selectedDateKey = ui.selectedDateKey ?? todayDateKey;
  const workday = toWorkday(selectedDateKey);
  const isWeekend = workday !== selectedDateKey;
  const setCalendarViewMode = (mode: CalendarViewMode) => {
    if (mode === "work-week" && isWeekend) ui.setSelectedDateKey(workday);
    ui.setCalendarViewMode(mode);
  };
  const calendarEvents = useCalendarMonthEvents({
    active: ui.section === "calendar",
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
    openedCalendarEvent,
  };
}
