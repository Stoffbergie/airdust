// @effect-diagnostics globalDate:off
import { useCallback, useEffect, useSyncExternalStore } from "react";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { addDays, toDateKey } from "../times/calendarDates.ts";
import { atMinute, formatMinute, moveStartTo, toMinute } from "../times/formTimes.ts";
import { type EventSpan, toEventSpan } from "../views/calendarEventTimes.ts";
import { isSameEvent, omitEvent } from "./eventCopies.ts";

const DAY_MINUTES = 24 * 60;
const STEP = 15;

/** The event whose panel is open, as the calendar behind the panel shows it. */
interface OpenEvent {
  readonly event: CalendarEventItem;
  /** The time that was picked and is not saved yet. */
  readonly pickedTimes?: EventSpan | undefined;
  /** Given where another time can be saved, or asked for. */
  readonly onMove?: ((times: EventSpan) => void) | undefined;
}

let openEvent: OpenEvent | undefined;
const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

/** Tells the calendar which event is open, and until when. */
function showOpenEvent(next: OpenEvent): () => void {
  const set = (value: OpenEvent | undefined) => {
    openEvent = value;
    for (const listener of listeners) listener();
  };
  set(next);
  return () => {
    if (openEvent === next) set(undefined);
  };
}

export function useOpenEvent(): OpenEvent | undefined {
  return useSyncExternalStore(subscribe, () => openEvent);
}

const isSameSpan = (a: EventSpan, b: EventSpan) =>
  a.startAt === b.startAt && a.endAt === b.endAt && a.isAllDay === b.isAllDay;

/** Shows the event in the calendar behind its panel at the time that is picked here. */
export function useShowInCalendar(
  event: CalendarEventItem,
  panel: {
    readonly form: { readonly times: EventSpan };
    readonly hasPickedTimes: boolean;
    readonly canMove: boolean;
    readonly savingStep: "move" | "delete" | undefined;
    readonly change: (next: { readonly times: EventSpan }) => void;
  },
  isCurrent: boolean,
  useUtc: boolean,
): void {
  const { startAt, endAt, isAllDay } = panel.form.times;
  const { hasPickedTimes, savingStep, change } = panel;
  const canMove = panel.canMove && savingStep === undefined;
  const moveTimes = useCallback((times: EventSpan) => change({ times }), [change]);
  const hasMovedFromBooked =
    !event.isCancelled &&
    savingStep !== "delete" &&
    (hasPickedTimes ||
      !isSameSpan(toEventSpan({ startAt, endAt, isAllDay }, useUtc), toEventSpan(event, useUtc)));
  useEffect(() => {
    if (!isCurrent) return;
    return showOpenEvent({
      event,
      pickedTimes: hasMovedFromBooked ? { startAt, endAt, isAllDay } : undefined,
      onMove: canMove && !isAllDay ? moveTimes : undefined,
    });
  }, [event, isCurrent, hasMovedFromBooked, canMove, moveTimes, startAt, endAt, isAllDay]);
}

/** The piece of an event that is on one day. */
function placeOnDay(event: CalendarEventItem, dateKey: string, useUtc: boolean): CalendarEventItem {
  const from = Math.max(0, toMinute(event.startAt, dateKey, useUtc));
  const to = Math.min(DAY_MINUTES, toMinute(event.endAt, dateKey, useUtc));
  return {
    ...event,
    dateKey,
    startHour: from / 60,
    durationMinutes: Math.max(0, to - from),
    timeRange: `${formatMinute(from)} – ${formatMinute(to)}`,
  };
}

export function listPieces(
  event: CalendarEventItem,
  useUtc: boolean,
): ReadonlyArray<CalendarEventItem> {
  const lastKey = toDateKey(Math.max(event.startAt, event.endAt - 1), useUtc);
  const pieces: Array<CalendarEventItem> = [];
  let dateKey = toDateKey(event.startAt, useUtc);
  while (dateKey <= lastKey) {
    pieces.push(placeOnDay(event, dateKey, useUtc));
    dateKey = addDays(dateKey, 1);
  }
  return pieces;
}

/** The events with the open one at the time that is picked for it, before that is saved. */
export function useEventsAsPicked(
  events: ReadonlyArray<CalendarEventItem>,
  { nowMs, useUtc }: { readonly nowMs: number; readonly useUtc: boolean },
): ReadonlyArray<CalendarEventItem> {
  const open = useOpenEvent();
  if (open?.pickedTimes === undefined) return events;
  const { event, pickedTimes } = open;
  const replaced = events.find((other) => isSameEvent(event, other));
  const owningAccounts = replaced?.owningAccounts ?? event.owningAccounts;
  const times = toEventSpan(pickedTimes, useUtc);
  const moved: CalendarEventItem = {
    ...event,
    ...times,
    past: times.endAt <= nowMs,
    proposedSlotLabel: undefined,
    ...(owningAccounts !== undefined && { owningAccounts }),
  };
  return [...omitEvent(events, event), ...listPieces(moved, useUtc)];
}

function stepAcrossDst(
  dayKey: string,
  minute: number,
  options: {
    readonly times: EventSpan;
    readonly direction: number;
    readonly latest: number;
    readonly useUtc: boolean;
  },
): number {
  let cursor = minute;
  let startAt = atMinute(dayKey, cursor, options.useUtc);
  if (options.direction < 0) {
    while (startAt >= options.times.startAt && cursor - STEP >= 0) {
      cursor -= STEP;
      startAt = atMinute(dayKey, cursor, options.useUtc);
    }
    return startAt < options.times.startAt ? startAt : options.times.startAt;
  }
  while (startAt <= options.times.startAt && cursor + STEP <= options.latest) {
    cursor += STEP;
    startAt = atMinute(dayKey, cursor, options.useUtc);
  }
  return startAt > options.times.startAt ? startAt : options.times.startAt;
}

/** Moves an event in the calendar. It snaps to quarters and stays within its day. */
export function shiftTimes(
  times: EventSpan,
  by: { readonly days: number; readonly minutes: number },
  useUtc: boolean,
): EventSpan {
  const isSameTime = Math.abs(by.minutes) < STEP / 2;
  if (by.days === 0 && isSameTime) return times;
  const startKey = toDateKey(times.startAt, useUtc);
  const start = toMinute(times.startAt, startKey, useUtc);
  const latest = Math.max(start, DAY_MINUTES - STEP);
  const snapped = isSameTime ? start : Math.round((start + by.minutes) / STEP) * STEP;
  const minute = Math.min(latest, Math.max(0, snapped));
  const targetDay = addDays(startKey, by.days);
  const nextStartAt =
    by.days === 0 && !isSameTime
      ? stepAcrossDst(targetDay, minute, {
          times,
          direction: Math.sign(by.minutes),
          latest,
          useUtc,
        })
      : atMinute(targetDay, minute, useUtc);
  return moveStartTo(times, nextStartAt);
}
