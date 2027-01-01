import { useMemo, useSyncExternalStore } from "react";

import { describeFailure, type FailureNotice, UNFORESEEN } from "../../../window/notices.ts";
import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import type { EventSpan } from "../views/calendarEventTimes.ts";
import { listPieces } from "./openEvent.ts";

/** An event that was moved or deleted here. It counts where the event was not read after it. */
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
  readonly notice: FailureNotice;
}

let changes: ReadonlyMap<string, EventChange> = new Map();
let monthReadAtMs = -1;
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

const isUnread = ({ answeredAtMs = Infinity }: EventChange, readAtMs = monthReadAtMs) =>
  answeredAtMs >= readAtMs;

const isWhereItWas = ({ startAt, endAt }: EventSpan, { from }: EventChange) =>
  from.some((times) => times.startAt === startAt && times.endAt === endAt);

/** The change that is on its way: a move until it is answered, a delete until it is read back. */
export function useSavingStep(eventId: string): "move" | "delete" | undefined {
  return useSyncExternalStore(subscribe, () => {
    const change = changes.get(eventId);
    if (change === undefined || !isUnread(change)) return undefined;
    if (change.times === undefined) return "delete";
    return change.answeredAtMs === undefined ? "move" : undefined;
  });
}

export function useEventRefusal(eventId: string): EventRefusal | undefined {
  return useSyncExternalStore(subscribe, () => refusals.get(eventId));
}

export function forgetRefusal(eventId: string): void {
  if (refusals.delete(eventId)) replaceChange(eventId, changes.get(eventId));
}

export function hasUnreadChanges(): boolean {
  return [...changes.values()].some((change) => isUnread(change));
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
  save: (onFailed: (error: unknown) => void) => Promise<boolean>,
): Promise<boolean> {
  const { id } = before;
  const previous = changes.get(id);
  const change = { from: [before, ...(previous?.from ?? [])], times };
  let failure: unknown;
  refusals.delete(id);
  replaceChange(id, change);
  const isTaken = await save((why) => {
    failure = why;
  });
  if (changes.get(id) !== change) return isTaken;
  if (!isTaken) {
    const title = times ? "Not moved" : "Not deleted";
    const reportText = `Airdust said “${title}” about an event.`;
    refusals.set(id, {
      title,
      notice: describeFailure(failure, UNFORESEEN, reportText),
    });
  }
  replaceChange(id, isTaken ? { ...change, answeredAtMs: performance.now() } : previous);
  return isTaken;
}

/** The opened event at the time it was moved to, until it was read after that. */
export function useMovedEvent(
  event: CalendarEventItem | null | undefined,
  readAtMs: number,
): CalendarEventItem | null | undefined {
  const change = useSyncExternalStore(subscribe, () => changes.get(event?.id ?? ""));
  return useMemo(() => {
    if (!event || !change || !isUnread(change, readAtMs)) return event;
    return isWhereItWas(event, change) ? { ...event, ...change.times } : event;
  }, [event, change, readAtMs]);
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
    const { times } = change;
    const loaded = shown.find(({ id }) => id === eventId);
    if (loaded === undefined || (times !== undefined && !isWhereItWas(loaded, change))) continue;
    const moved = times && { ...loaded, ...times, past: times.endAt <= nowMs };
    const pieces = moved === undefined ? [] : listPieces(moved, useUtc);
    shown = [...shown.filter(({ id }) => id !== eventId), ...pieces];
  }
  return shown;
}
