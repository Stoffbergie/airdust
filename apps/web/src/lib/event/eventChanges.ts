import { useSyncExternalStore } from "react";

import type { EventSpan } from "../calendarEventTimes.ts";
import type { CalendarEventItem } from "../workspaceTypes.ts";
import { listPieces } from "./openEvent.ts";

/** An event that was moved or deleted here, until the calendar was read again after that. */
interface EventChange {
  readonly before: CalendarEventItem;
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

export function useIsSavingEvent(eventId: string): boolean {
  return useSyncExternalStore(subscribe, () => {
    const change = changes.get(eventId);
    return change !== undefined && change.answeredAtMs === undefined;
  });
}

export function useEventRefusal(eventId: string): EventRefusal | undefined {
  return useSyncExternalStore(subscribe, () => refusals.get(eventId));
}

export function forgetRefusal(eventId: string): void {
  if (refusals.delete(eventId)) replaceChange(eventId, changes.get(eventId));
}

export function hasEventChanges(): boolean {
  return changes.size > 0;
}

/** Lets go of what the calendar took before it was read at this time. */
export function forgetChangesBefore(askedAtMs: number): void {
  for (const [eventId, { answeredAtMs = Infinity }] of changes) {
    if (answeredAtMs < askedAtMs) replaceChange(eventId, undefined);
  }
}

/** Shows an event at other times, or gone, while that is saved. It goes back when that fails. */
export async function changeAtOnce(
  before: CalendarEventItem,
  times: EventSpan | undefined,
  save: (onFailed: (reason: string) => void) => Promise<boolean>,
): Promise<boolean> {
  const { id } = before;
  const previous = changes.get(id);
  const change = { before, times };
  let reason = "";
  refusals.delete(id);
  replaceChange(id, change);
  const isTaken = await save((why) => {
    reason = why;
  });
  if (changes.get(id) !== change) return isTaken;
  if (!isTaken) refusals.set(id, { title: times ? "Not moved" : "Not deleted", reason });
  const answered = previous?.answeredAtMs === undefined ? undefined : previous;
  replaceChange(id, isTaken ? { ...change, answeredAtMs: performance.now() } : answered);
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
  for (const [eventId, { before, times }] of latestChanges) {
    const loaded = shown.find(({ id }) => id === eventId);
    const isWhereItWas = loaded?.startAt === before.startAt && loaded.endAt === before.endAt;
    if (loaded === undefined || (times !== undefined && !isWhereItWas)) continue;
    const moved = times && { ...loaded, ...times, past: times.endAt <= nowMs };
    const pieces = moved === undefined ? [] : listPieces(moved, useUtc);
    shown = [...shown.filter(({ id }) => id !== eventId), ...pieces];
  }
  return shown;
}
