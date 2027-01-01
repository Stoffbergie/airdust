import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { SnoozePresetView } from "@airdust/contracts";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { buildMonthCells } from "../../calendar/times/calendarDates.ts";

interface LoadedPresets {
  readonly revision: number;
  readonly presets: ReadonlyArray<SnoozePresetView>;
}

/**
 * Loads the times to choose from and keeps them current with `revision`. Null until they are there,
 * none when they do not come.
 */
export function useSnoozePresets(revision: number): ReadonlyArray<SnoozePresetView> | null {
  const [loaded, setLoaded] = useState<LoadedPresets>();
  useEffect(() => {
    let isCurrent = true;
    void callDaemonRpc<ReadonlyArray<SnoozePresetView>>("inbox.listSnoozePresets")
      .then((presets) => {
        if (isCurrent) setLoaded({ revision, presets });
      })
      .catch(() => {
        if (isCurrent) setLoaded((shown) => ({ revision, presets: shown?.presets ?? [] }));
      });
    return () => {
      isCurrent = false;
    };
  }, [revision]);
  return loaded?.presets ?? null;
}

/** The events on the days around a month: not known yet, not to be had, or here with read state. */
export type MonthEvents =
  | "loading"
  | "failed"
  | {
      readonly events: ReadonlyArray<CalendarEventItem>;
      readonly isRead: boolean;
    };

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
    void Promise.all([
      callDaemonRpc<boolean>("calendar.areDaysRead", { fromDateKey, dayCount }),
      callDaemonRpc<ReadonlyArray<CalendarEventItem>>("calendar.listDays", {
        fromDateKey,
        dayCount,
      }),
    ])
      .then(([isRead, events]) => {
        if (isCurrent) setMonth({ fromDateKey, revision, events: { events, isRead } });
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
