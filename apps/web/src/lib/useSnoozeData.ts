import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { SnoozePresetView } from "@airdust/contracts";

import { buildMonthCells } from "./calendarDates.ts";
import type { CalendarEventItem } from "./workspaceTypes.ts";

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

/** The events on the days around a month: not known yet, not to be had, or here. */
export type MonthEvents = "loading" | "failed" | ReadonlyArray<CalendarEventItem>;

interface LoadedMonth {
  readonly fromDateKey: string;
  readonly revision: number;
  readonly events: MonthEvents;
}

/**
 * Loads the events around the month of a date and keeps them current with `revision`. Without a
 * date there is nothing to load. A month that `isBehind` is not the one on screen, so it does not
 * take the place of that one in the calendar that is read again.
 */
export function useMonthEvents(
  dateKey: string | undefined,
  revision: number,
  { isBehind = false }: { readonly isBehind?: boolean } = {},
): MonthEvents {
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
        isAhead: isBehind,
      }),
    ])
      .then(([isRead, events]) => {
        if (isCurrent) setMonth({ fromDateKey, revision, events: isRead ? events : "loading" });
      })
      .catch(() => {
        if (isCurrent) setMonth({ fromDateKey, revision, events: "failed" });
      });
    return () => {
      isCurrent = false;
    };
  }, [fromDateKey, dayCount, revision, isBehind]);

  return month !== undefined && month.fromDateKey === fromDateKey ? month.events : "loading";
}
