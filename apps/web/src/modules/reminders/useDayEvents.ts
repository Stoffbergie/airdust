import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import { isAttended } from "@airdust/shared/calendar/calendarLayout";
import { foldCopies } from "@airdust/shared/calendar/eventCopies";

import type { AccountSummary, CalendarEventItem } from "../../workspace/workspaceTypes.ts";
import { addDays } from "../calendar/times/calendarDates.ts";
import { isRealCalendar, matchesVisibleCalendars } from "../calendar/views/calendarVisibility.ts";

type DayEvents = ReadonlyArray<CalendarEventItem>;

/** The calendars of the person, which of them are switched on, and when something changed. */
export interface PersonCalendars {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly visibleCals: Parameters<typeof matchesVisibleCalendars>[1];
  readonly revision: number;
}

interface Days {
  readonly fromDateKey: string;
  readonly dayCount: number;
  /** The days are not on screen, so the daemon keeps following the ones that are. */
  readonly isAhead: boolean;
}

interface LoadedDays {
  readonly revision: number;
  readonly days: ReadonlyMap<string, DayEvents | undefined>;
}

/**
 * Loads the days again after every change, and keeps the last answer until the next one. A day that
 * could not be read or whose calendar window is still unread is recorded as undefined so stale
 * responses from an older revision never take its place.
 */
function useLoadedDays({ fromDateKey, dayCount, isAhead }: Days, revision: number): LoadedDays {
  const [loaded, setLoaded] = useState<LoadedDays>({ revision: -1, days: new Map() });
  useEffect(() => {
    let isCurrent = true;
    const dateKeys = Array.from({ length: dayCount }, (_, index) => addDays(fromDateKey, index));
    const markUnread = () => {
      setLoaded({ revision, days: new Map(dateKeys.map((key) => [key, undefined])) });
    };
    const remember = ([isRead, events]: readonly [boolean, DayEvents]) => {
      if (!isCurrent) return;
      if (!isRead) {
        markUnread();
        return;
      }
      const byDay = Map.groupBy(events, ({ dateKey }) => dateKey);
      setLoaded({ revision, days: new Map(dateKeys.map((key) => [key, byDay.get(key) ?? []])) });
    };
    void Promise.all([
      callDaemonRpc<boolean>("calendar.areDaysRead", { fromDateKey, dayCount }),
      callDaemonRpc<DayEvents>("calendar.listDays", { fromDateKey, dayCount, isAhead }),
    ])
      .then(remember)
      .catch(() => {
        if (isCurrent) markUnread();
      });
    return () => {
      isCurrent = false;
    };
  }, [fromDateKey, dayCount, isAhead, revision]);
  return loaded;
}

/**
 * What the person goes to in the coming days, whatever the calendar shows. Nothing while it is
 * read.
 */
export function useBusyDays(
  days: { readonly fromDateKey: string; readonly dayCount: number },
  revision: number,
): (dateKey: string) => DayEvents | undefined {
  const loaded = useLoadedDays({ ...days, isAhead: true }, revision);
  return (dateKey) =>
    loaded.days.get(dateKey)?.filter((event) => isAttended(event) && !event.isAllDay);
}

/** The events of a day: all attended timed events for availability, and the visible ones to draw. */
export interface DayEventSlices {
  readonly busy: DayEvents;
  readonly shown: DayEvents;
}

function pickFreshDay(shown: LoadedDays, next: LoadedDays, dateKey: string): DayEvents | undefined {
  const hasShown = shown.days.has(dateKey);
  const hasNext = next.days.has(dateKey);
  if (!hasShown) return next.days.get(dateKey);
  if (!hasNext) return shown.days.get(dateKey);
  if (next.revision === shown.revision) return next.days.get(dateKey) ?? shown.days.get(dateKey);
  return next.revision > shown.revision ? next.days.get(dateKey) : shown.days.get(dateKey);
}

/**
 * What the person goes to on the day on screen, two days either side, today and tomorrow. Nothing
 * for a day that is still being read.
 */
export function useDayEvents(
  { shownDateKey, todayDateKey }: { readonly shownDateKey: string; readonly todayDateKey: string },
  calendars: PersonCalendars,
): (dateKey: string) => DayEventSlices | undefined {
  const { revision, accounts, visibleCals, hiddenAccountIds } = calendars;
  const shown = useLoadedDays(
    { fromDateKey: addDays(shownDateKey, -2), dayCount: 5, isAhead: false },
    revision,
  );
  const next = useLoadedDays({ fromDateKey: todayDateKey, dayCount: 2, isAhead: true }, revision);
  const hasRealCalendars = accounts.some(isRealCalendar);
  return (dateKey) => {
    const raw = pickFreshDay(shown, next, dateKey);
    if (raw === undefined) return undefined;
    const busy = raw.filter((event) => isAttended(event) && !event.isAllDay);
    const visible = busy.filter((event) =>
      matchesVisibleCalendars(event, visibleCals, hiddenAccountIds, hasRealCalendars),
    );
    return { busy, shown: foldCopies(visible) };
  };
}
