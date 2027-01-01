import { useEffect, useMemo, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { omitEvent } from "../event/eventCopies.ts";
import { addMonths } from "../times/calendarDates.ts";

const MAX_SPAN_MONTHS = 24;

/** Every month key (YYYY-MM-01) from startKey through endKey inclusive. */
export function listSpanMonths(startKey: string, endKey: string): ReadonlyArray<string> {
  const months: Array<string> = [];
  let current = `${startKey.slice(0, 7)}-01`;
  const last = `${endKey.slice(0, 7)}-01`;
  while (current <= last && months.length < MAX_SPAN_MONTHS) {
    months.push(current);
    current = addMonths(current, 1);
  }
  return months;
}

interface CachedMonth {
  readonly revision: number;
  readonly events: ReadonlyArray<CalendarEventItem>;
  readonly isRead: boolean;
}

type Months = ReadonlyMap<string, CachedMonth>;

/** The events of every month the form needs, loaded once each while it is open. */
export interface FormEvents {
  readonly all: ReadonlyArray<CalendarEventItem>;
  /** All but the open event and its copies. */
  readonly others: ReadonlyArray<CalendarEventItem>;
  readonly hasLoaded: (dateKey: string) => boolean;
}

const toMonthKey = (dateKey: string) => dateKey.slice(0, 7);

function daysInMonth(monthKey: string): number {
  const [year = 2000, month = 1] = monthKey.split("-").map(Number);
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Loads the exact calendar months of these dates, without overlap or moving the calendar view. */
export function useFormEvents(
  dateKeys: ReadonlyArray<string>,
  revision = 0,
  openEvent?: CalendarEventItem,
): FormEvents {
  const [months, setMonths] = useState<Months>(new Map());
  const [failed, setFailed] = useState<ReadonlyMap<string, number>>(new Map());
  const needed = [...new Set(dateKeys.map(toMonthKey))];
  const missing = needed.find(
    (monthKey) => months.get(monthKey)?.revision !== revision && failed.get(monthKey) !== revision,
  );

  useEffect(() => {
    if (missing === undefined) return;
    let isCurrent = true;
    const days = { fromDateKey: `${missing}-01`, dayCount: daysInMonth(missing) };
    void Promise.all([
      callDaemonRpc<ReadonlyArray<CalendarEventItem>>("calendar.listDays", days),
      callDaemonRpc<boolean>("calendar.areDaysRead", days),
    ])
      .then(([events, isRead]) => {
        if (isCurrent) {
          setMonths((known) => new Map([...known, [missing, { revision, events, isRead }]]));
        }
      })
      .catch(() => {
        if (!isCurrent) return;
        setFailed((known) => new Map([...known, [missing, revision]]));
        setMonths((known) => {
          const prior = known.get(missing);
          return new Map([
            ...known,
            [missing, { revision, events: prior?.events ?? [], isRead: false }],
          ]);
        });
      });
    return () => {
      isCurrent = false;
    };
  }, [missing, revision]);

  const neededKey = needed.join(" ");
  const all = useMemo(() => {
    const active = neededKey.split(" ").filter(Boolean);
    return [
      ...new Map(
        active
          .flatMap((monthKey) => months.get(monthKey)?.events ?? [])
          .map((event) => [`${event.id} ${event.dateKey}`, event] as const),
      ).values(),
    ];
  }, [months, neededKey]);
  const others = useMemo(() => omitEvent(all, openEvent), [all, openEvent]);
  return {
    all,
    others,
    hasLoaded: (dateKey) => {
      const entry = months.get(toMonthKey(dateKey));
      return entry?.revision === revision && entry.isRead;
    },
  };
}
