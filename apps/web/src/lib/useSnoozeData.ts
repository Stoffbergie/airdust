import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { SnoozePresetView } from "@airdust/contracts";

import { buildMonthCells } from "./calendarDates.ts";
import type { CalendarEventItem } from "./workspaceTypes.ts";

/** Loads the times to choose from. Null until they are there, none when they do not come. */
export function useSnoozePresets(): ReadonlyArray<SnoozePresetView> | null {
  const [presets, setPresets] = useState<ReadonlyArray<SnoozePresetView> | null>(null);
  useEffect(() => {
    let isCurrent = true;
    void callDaemonRpc<ReadonlyArray<SnoozePresetView>>("inbox.listSnoozePresets")
      .then((loaded) => {
        if (isCurrent) setPresets(loaded);
      })
      .catch(() => {
        if (isCurrent) setPresets([]);
      });
    return () => {
      isCurrent = false;
    };
  }, []);
  return presets;
}

/** The events on the days around a month: still loading, not to be had, or here. */
export type MonthEvents = "loading" | "failed" | ReadonlyArray<CalendarEventItem>;

interface LoadedMonth {
  readonly fromDateKey: string;
  readonly revision: number;
  readonly events: MonthEvents;
}

/**
 * Loads the events around the month of a date and keeps them current with `revision`. Without a
 * date there is nothing to load.
 */
export function useMonthEvents(dateKey: string | undefined, revision: number): MonthEvents {
  const cells = dateKey === undefined ? [] : buildMonthCells(dateKey);
  const fromDateKey = cells[0]?.dateKey;
  const dayCount = cells.length;
  const [month, setMonth] = useState<LoadedMonth>();

  useEffect(() => {
    if (fromDateKey === undefined) return;
    let isCurrent = true;
    void callDaemonRpc<ReadonlyArray<CalendarEventItem>>("calendar.listDays", {
      fromDateKey,
      dayCount,
    })
      .then((events) => {
        if (isCurrent) setMonth({ fromDateKey, revision, events });
      })
      .catch(() => {
        if (isCurrent) setMonth({ fromDateKey, revision, events: "failed" });
      });
    return () => {
      isCurrent = false;
    };
  }, [fromDateKey, dayCount, revision]);

  return month !== undefined && month.fromDateKey === fromDateKey ? month.events : "loading";
}
