// @effect-diagnostics globalTimers:off
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { formatDayLabel } from "@airdust/shared/inbox/inboxTime";

import type { Clock } from "../../ui/behaviour/useClock.ts";
import { useSteadyCallback } from "../../ui/behaviour/useSteadyCallback.ts";
import type { ReminderSummaryView } from "../../workspace/workspaceTypes.ts";
import { formatHourOfDay, readStartHour } from "../calendar/meeting/meetingTimes.ts";
import { addDays, toDateKey } from "../calendar/times/calendarDates.ts";
import { toClock, toTimestamp } from "../calendar/views/calendarEventTimes.ts";
import {
  type DayPlace,
  findDayRange,
  findFreeMinute,
  findQuickPlaces,
  isSlotFree,
  roundUpToStep,
  type QuickPlace,
  stepToFree,
  WHOLE_DAY,
} from "./reminderDay.ts";
import { type PersonCalendars, useDayEvents } from "./useDayEvents.ts";

/** How long someone who moves a reminder step by step can go on before it is saved. */
const SETTLE_MS = 800;

const MINUTE_MS = 60_000;
const MAX_DST_SHIFT_MINUTES = 120;

function toMinute(ms: number, useUtc: boolean): number {
  return readStartHour(toClock(ms, useUtc)) * 60;
}

/**
 * Converts a chosen slot to a real future timestamp, skipping nonexistent spring-forward times and
 * picking the repeated occurrence during a fall-back shift (30 or 60 minutes) when the first has
 * already passed.
 */
export function resolveSlotTimestamp(
  dateKey: string,
  minute: number,
  { nowMs, useUtc }: Clock,
): number | undefined {
  const clock = formatHourOfDay(minute / 60);
  const first = toTimestamp(dateKey, clock, { useUtc });
  if (!useUtc && toClock(first, false) !== clock) return undefined;
  if (first >= nowMs) return first;
  if (useUtc) return undefined;
  for (let shift = 15; shift <= MAX_DST_SHIFT_MINUTES; shift += 15) {
    const later = first + shift * MINUTE_MS;
    if (toClock(later, false) === clock && later >= nowMs) return later;
  }
  return undefined;
}

/** Moves at once on screen, and for real when the person stops or goes elsewhere. */
function useSettledMove(isDone: boolean, onCommit: (place: DayPlace) => void) {
  const [asked, setAsked] = useState<DayPlace>();
  const isDoneRef = useRef(isDone);
  const commit = useSteadyCallback(onCommit);
  const waiting = useRef<{
    readonly timer: ReturnType<typeof setTimeout>;
    readonly place: DayPlace;
  }>(undefined);

  if (isDone && asked !== undefined) setAsked(undefined);

  const cancel = useCallback(() => {
    clearTimeout(waiting.current?.timer);
    waiting.current = undefined;
    setAsked(undefined);
  }, []);

  useEffect(() => {
    isDoneRef.current = isDone;
    if (!isDone) return;
    clearTimeout(waiting.current?.timer);
    waiting.current = undefined;
  }, [isDone]);

  useEffect(
    () => () => {
      const pending = waiting.current;
      clearTimeout(pending?.timer);
      waiting.current = undefined;
      if (!isDoneRef.current && pending !== undefined) commit(pending.place);
    },
    [commit],
  );

  const flush = () => {
    const pending = waiting.current;
    if (pending === undefined) return;
    cancel();
    if (!isDoneRef.current) commit(pending.place);
  };
  const move = (place: DayPlace) => {
    cancel();
    if (!isDoneRef.current) commit(place);
  };
  const moveStep = (place: DayPlace) => {
    if (isDoneRef.current) return;
    clearTimeout(waiting.current?.timer);
    waiting.current = {
      timer: setTimeout(() => move(place), SETTLE_MS),
      place,
    };
    setAsked(place);
  };
  return { asked: isDone ? undefined : asked, cancel, flush, move, moveStep };
}

function findOwnPlace(
  { dueAt, isAllDay }: ReminderSummaryView,
  useUtc: boolean,
): Partial<DayPlace> {
  if (dueAt === undefined) return {};
  const dateKey = toDateKey(dueAt, useUtc);
  return isAllDay ? { dateKey } : { dateKey, minute: toMinute(dueAt, useUtc) };
}

/** Which day to show, and where on it the reminder and the time now are. */
function findShownPlace(options: {
  readonly own: Partial<DayPlace>;
  readonly browsedDateKey: string | undefined;
  readonly isDone: boolean;
  readonly clock: Clock;
}) {
  const { own, browsedDateKey, isDone } = options;
  const { nowMs, useUtc } = options.clock;
  const todayDateKey = toDateKey(nowMs, useUtc);
  const isOver = !isDone && own.dateKey !== undefined && own.dateKey < todayDateKey;
  const ownDateKey = isOver ? undefined : own.dateKey;
  const browsed =
    !isDone && browsedDateKey !== undefined && browsedDateKey < todayDateKey
      ? undefined
      : browsedDateKey;
  const dateKey = browsed ?? ownDateKey ?? todayDateKey;
  const nowMinute = toMinute(nowMs, useUtc);
  const earliestNowMinute = nowMinute + (nowMs % 60_000 > 0 ? 1 : 0);
  return {
    todayDateKey,
    dateKey,
    minute: own.dateKey === dateKey ? own.minute : undefined,
    nowMinute,
    earliestNowMinute,
    isToday: dateKey === todayDateKey,
  };
}

interface DayMoveOptions {
  readonly own: Partial<DayPlace>;
  readonly shown: ReturnType<typeof findShownPlace>;
  readonly clock: Clock;
  readonly readDay: ReturnType<typeof useDayEvents>;
  readonly settled: ReturnType<typeof useSettledMove>;
  readonly browse: (dateKey: string | undefined) => void;
}

/** The ways to move the reminder, none of which choose a time on a day that is not read yet. */
function createDayMoves(options: DayMoveOptions) {
  const { own, clock, readDay, browse } = options;
  const { asked, flush, move, moveStep } = options.settled;
  const { dateKey, todayDateKey, earliestNowMinute, minute } = options.shown;
  const busyEvents = readDay(dateKey)?.busy;
  const resolveOn = (onDateKey: string) => (slot: number) =>
    resolveSlotTimestamp(onDateKey, slot, clock);
  const firstFree = (onDateKey: string) => {
    if (onDateKey < todayDateKey) return WHOLE_DAY.to;
    return onDateKey === todayDateKey ? roundUpToStep(earliestNowMinute) : 0;
  };

  const goTo = (place: Omit<QuickPlace, "label">) => {
    if (place.minute === undefined) return;
    browse(undefined);
    const isThere = place.dateKey === own.dateKey && place.minute === own.minute;
    if (!isThere || asked !== undefined) move({ dateKey: place.dateKey, minute: place.minute });
  };
  const goByDays = (distance: 1 | -1) => {
    flush();
    browse(addDays(dateKey, distance));
  };
  const goByStep = (direction: 1 | -1) => {
    if (minute === undefined || busyEvents === undefined) return;
    const freeRange = { ...WHOLE_DAY, from: firstFree(dateKey) };
    const free = stepToFree(busyEvents, {
      minute,
      direction,
      range: freeRange,
      resolveSlot: resolveOn(dateKey),
    });
    if (free !== undefined) moveStep({ dateKey, minute: free });
  };
  return {
    canGoBack: dateKey > todayDateKey,
    canGoOn: true,
    findFree: (wanted: number) =>
      busyEvents === undefined
        ? undefined
        : findFreeMinute(
            busyEvents,
            wanted,
            { from: firstFree(dateKey), to: WHOLE_DAY.to },
            resolveOn(dateKey),
          ),
    goTo,
    goToMinute: (wanted: number) => goTo({ dateKey, minute: wanted }),
    goByStep,
    goByDays,
  };
}

/** The day next to a reminder: what is on it, where the reminder is and where it can go. */
export function useReminderDay(options: {
  readonly reminder: ReminderSummaryView;
  readonly calendars: PersonCalendars;
  readonly clock: Clock;
  readonly onMove: (dueAt: number) => void;
}) {
  const { reminder, clock } = options;
  const { useUtc } = clock;
  const isDone = reminder.completed;
  const latestReadDay = useRef<ReturnType<typeof useDayEvents>>(undefined);
  const settled = useSettledMove(isDone, (place) => {
    const busy = latestReadDay.current?.(place.dateKey)?.busy;
    if (busy === undefined) return;
    const resolve = (slot: number) => resolveSlotTimestamp(place.dateKey, slot, clock);
    if (!isSlotFree(busy, place.minute, resolve)) return;
    const ts = resolve(place.minute);
    if (ts !== undefined) options.onMove(ts);
  });
  const [browsedDateKey, setBrowsedDateKey] = useState<string>();
  const own = settled.asked ?? findOwnPlace(reminder, useUtc);
  const shown = findShownPlace({ own, browsedDateKey, isDone, clock });
  const { todayDateKey, dateKey, minute } = shown;
  const nowMinute = shown.isToday ? shown.nowMinute : undefined;
  const readDay = useDayEvents({ shownDateKey: dateKey, todayDateKey }, options.calendars);
  useLayoutEffect(() => {
    latestReadDay.current = readDay;
  }, [readDay]);

  const { asked, cancel } = settled;
  const askedBusy = asked === undefined ? undefined : readDay(asked.dateKey)?.busy;
  const isAskedBlocked =
    asked !== undefined &&
    (askedBusy === undefined ||
      !isSlotFree(askedBusy, asked.minute, (slot) =>
        resolveSlotTimestamp(asked.dateKey, slot, clock),
      ));
  useEffect(() => {
    if (isAskedBlocked) cancel();
  }, [isAskedBlocked, cancel]);

  const events = readDay(dateKey)?.shown ?? [];
  const shownMinutes = [nowMinute, minute].filter((shownMinute) => shownMinute !== undefined);
  const range = findDayRange(events, shownMinutes);

  return {
    label: formatDayLabel(toTimestamp(dateKey, "12:00", { useUtc }), clock.nowMs, useUtc),
    dateKey,
    events,
    range,
    nowMinute,
    minute,
    isDone,
    quickPlaces: findQuickPlaces({
      readDay,
      todayDateKey,
      nowMinute: shown.earliestNowMinute,
      resolveSlot: (key, slot) => resolveSlotTimestamp(key, slot, clock),
    }),
    ...createDayMoves({ own, shown, clock, readDay, settled, browse: setBrowsedDateKey }),
  };
}

/** The day next to a reminder, as `useReminderDay` gives it. */
export type ReminderDayState = ReturnType<typeof useReminderDay>;
