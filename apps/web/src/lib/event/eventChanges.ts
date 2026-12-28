import { useSyncExternalStore } from "react";

import type { EventSpan } from "../calendarEventTimes.ts";
import type { CalendarEventItem } from "../workspaceTypes.ts";
import { listPieces } from "./openEvent.ts";

/** An event that was moved or deleted here. It counts until the month on screen was read after it. */
interface EventChange {
  /** Where a month can still have it: its old time, and those before it. */
  readonly from: ReadonlyArray<EventSpan>;
  /** Absent when it was deleted. */
  readonly times: EventSpan | undefined;
  /** When the calendar took it. Absent while it is being saved. */
  readonly answeredAtMs?: number | undefined;
}

/** A move or delete the calendar did not take, and why. */
export interface EventRefusal {
  readonly title: "Not moved" | "Not deleted";
  readonly reason: string;
}

let changes: ReadonlyMap<string, EventChange> = new Map();
let monthReadAtMs = -1;
let answerCount = 0;
const refusals = new Map<string, EventRefusal>();
const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

function replaceChange(eventId: string, change: EventChange | undefined): void {
  const others = [...changes].filter(([id]) => id !== eventId);
  changes = new Map(change === undefined ? others : [...others, [eventId, change]]);
  for (const listener of listeners) listener();
}

const isUnread = ({ answeredAtMs = Infinity }: EventChange) => answeredAtMs >= monthReadAtMs;

/** Goes up with every change the calendar took, so the month on screen is read after it. */
export function useAnswerCount(): number {
  return useSyncExternalStore(subscribe, () => answerCount);
}

/** Whether a change is on its way, or taken but not read back yet. */
export function useIsSavingEvent(eventId: string): boolean {
  return useSyncExternalStore(subscribe, () => {
    const change = changes.get(eventId);
    return change !== undefined && isUnread(change);
  });
}

export function useEventRefusal(eventId: string): EventRefusal | undefined {
  return useSyncExternalStore(subscribe, () => refusals.get(eventId));
}

export function forgetRefusal(eventId: string): void {
  if (refusals.delete(eventId)) replaceChange(eventId, changes.get(eventId));
}

export function hasUnreadChanges(): boolean {
  return [...changes.values()].some(isUnread);
}

/** Tells when the month on screen was read. What the calendar took before that is in it. */
export function showMonthReadAt(askedAtMs: number): void {
  if (askedAtMs === monthReadAtMs) return;
  monthReadAtMs = askedAtMs;
  changes = new Map(changes);
  for (const listener of listeners) listener();
}

/** Shows an event at other times, or gone, while that is saved. It goes back when that fails. */
export async function changeAtOnce(
  before: CalendarEventItem,
  times: EventSpan | undefined,
  save: (onFailed: (reason: string) => void) => Promise<boolean>,
): Promise<boolean> {
  const { id } = before;
  const previous = changes.get(id);
  const change = { from: [before, ...(previous?.from ?? [])], times };
  let reason = "";
  refusals.delete(id);
  replaceChange(id, change);
  const isTaken = await save((why) => {
    reason = why;
  });
  if (changes.get(id) !== change) return isTaken;
  if (!isTaken) refusals.set(id, { title: times ? "Not moved" : "Not deleted", reason });
  if (isTaken) answerCount += 1;
  replaceChange(id, isTaken ? { ...change, answeredAtMs: performance.now() } : previous);
  return isTaken;
}

/**
 * The events with what was changed here, by their own id. An event only moves while it is still
 * where it was, so whatever the calendar says about it since then wins.
 */
export function useChangedEvents(
  events: ReadonlyArray<CalendarEventItem>,
  { nowMs, useUtc }: { readonly nowMs: number; readonly useUtc: boolean },
): ReadonlyArray<CalendarEventItem> {
  const latestChanges = useSyncExternalStore(subscribe, () => changes);
  let shown = events;
  for (const [eventId, change] of latestChanges) {
    if (!isUnread(change)) continue;
    const { from, times } = change;
    const loaded = shown.find(({ id }) => id === eventId);
    const isWhereItWas = from.some(
      ({ startAt, endAt }) => loaded?.startAt === startAt && loaded.endAt === endAt,
    );
    if (loaded === undefined || (times !== undefined && !isWhereItWas)) continue;
    const moved = times && { ...loaded, ...times, past: times.endAt <= nowMs };
    const pieces = moved === undefined ? [] : listPieces(moved, useUtc);
    shown = [...shown.filter(({ id }) => id !== eventId), ...pieces];
  }
  return shown;
}
