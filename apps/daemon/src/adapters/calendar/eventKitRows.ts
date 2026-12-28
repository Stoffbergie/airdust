// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { listParts, PART_SIZE, readInParts } from "../readInParts.ts";
import type { EventKitExportedEvent, EventKitReadResult } from "./eventKitBridge.ts";

/** Enough for a new version on every pass between two long reads, also when one of those fails. */
const MAX_SEEN_VERSIONS = 64;

/** Stretch of time read from Apple Calendar in one go. */
export interface CalendarWindow {
  readonly fromMs: number;
  readonly toMs: number;
}

/** What was last stored for an event, and the latest versions of it that Apple Calendar has listed. */
export interface AppliedEvent {
  /** Nothing when the event has to be stored again. */
  readonly print: string | undefined;
  readonly seen: ReadonlySet<string>;
}

export function fingerprint(value: unknown): string {
  return NodeCrypto.hash("sha1", JSON.stringify(value), "base64");
}

export function toEventRowId(ev: EventKitExportedEvent): string {
  return `ek-${ev.providerEventId}-${ev.occurrenceKey}`;
}

/** Apple Calendar lists the attendees in any order, which is no change to the event. */
function sortAttendees(ev: EventKitExportedEvent): EventKitExportedEvent {
  const attendees = ev.attendees.toSorted(
    (a, b) => a.email.localeCompare(b.email) || a.name.localeCompare(b.name),
  );
  return { ...ev, attendees };
}

/** Gives every event its row. A copy of the same event in a second calendar gets one of its own. */
export function assignRowIds(
  owners: Map<string, string>,
  events: ReadonlyArray<EventKitExportedEvent>,
) {
  return events.map(sortAttendees).map((ev) => {
    const sharedId = toEventRowId(ev);
    const ownId = `${sharedId}@${ev.accountId}`;
    const isShared = (owners.get(sharedId) ?? ev.accountId) !== ev.accountId;
    const id = isShared || owners.has(ownId) ? ownId : sharedId;
    owners.set(id, ev.accountId);
    return { ev, id, print: fingerprint(ev) };
  });
}

/**
 * Picks in steps the copy to store of an event that is listed twice: the one with news, or else the
 * stored one.
 */
export function* keepOneCopyEach(
  entries: ReturnType<typeof assignRowIds>,
  applied: ReadonlyMap<string, AppliedEvent>,
) {
  const copies = Map.groupBy(entries, (entry) => entry.id);
  return yield* readInParts([...copies], (part) =>
    part.flatMap(([id, listed]) => {
      const known = applied.get(id);
      const news = listed.findLast((entry) => known?.seen.has(entry.print) !== true);
      const stored = listed.find((entry) => entry.print === known?.print);
      const chosen = news ?? stored ?? listed.at(-1);
      if (chosen === undefined) return [];
      const versions = new Set([...listed.map((entry) => entry.print), ...(known?.seen ?? [])]);
      return [{ ...chosen, seen: new Set([...versions].slice(0, MAX_SEEN_VERSIONS)) }];
    }),
  );
}

interface StoredEventRow {
  readonly id: string;
  readonly account_id: string;
  readonly provider_event_id: string;
  readonly occurrence_key: string;
  readonly provider_start_at: number;
}

/** Names the calendar behind every row id in use. A hidden event has no row, only its kept edit. */
export function listRowOwners(
  store: StoreDb,
  rows: ReadonlyArray<StoredEventRow>,
): Map<string, string> {
  const kept = sqlAll<{ readonly id: string; readonly account_id: string }>(
    store.db,
    `SELECT event_id AS id, json_extract(provider_base, '$[5]') AS account_id
     FROM local_calendar_overrides WHERE provider_base IS NOT NULL`,
  );
  return new Map([...kept, ...rows].map((row) => [row.id, row.account_id]));
}

/** Reads the rows of all events from Apple Calendar in steps. */
export function* listStoredRows(store: StoreDb): Generator<void, Array<StoredEventRow>> {
  const rows: Array<StoredEventRow> = [];
  let lastRowid = 0;
  let isMore = true;
  while (isMore) {
    const part = sqlAll<StoredEventRow & { readonly rowid: number }>(
      store.db,
      `SELECT e.rowid, e.id, e.account_id, e.provider_event_id, e.occurrence_key,
              COALESCE(json_extract(kept.provider_base, '$[2]'), e.start_at) AS provider_start_at
       FROM calendar_events e LEFT JOIN local_calendar_overrides kept ON kept.event_id = e.id
       WHERE e.rowid > ? ORDER BY e.rowid LIMIT ?`,
      lastRowid,
      PART_SIZE,
    );
    for (const row of part) if (row.id.startsWith("ek-")) rows.push(row);
    lastRowid = part.at(-1)?.rowid ?? lastRowid;
    isMore = part.length === PART_SIZE;
    yield;
  }
  return rows;
}

/** Finds in steps the rows of events that a read shows are gone from Apple Calendar. */
export function* findRemovedRowIds(
  rows: ReadonlyArray<StoredEventRow>,
  read: EventKitReadResult,
  window: CalendarWindow,
): Generator<void, Set<string>> {
  const toEventKey = (accountId: string, providerEventId: string) =>
    `${accountId} ${providerEventId}`;
  const calendarIds = new Set(read.calendars.map((calendar) => calendar.accountId));
  const present = new Set<string>();
  const singleEvents = new Set<string>();
  for (const part of listParts(read.events)) {
    for (const ev of part) {
      const eventKey = toEventKey(ev.accountId, ev.providerEventId);
      present.add(`${eventKey} ${ev.occurrenceKey}`);
      if (ev.isRecurring === false) singleEvents.add(eventKey);
    }
    yield;
  }
  const isRemoved = (row: StoredEventRow): boolean => {
    const eventKey = toEventKey(row.account_id, row.provider_event_id);
    if (present.has(`${eventKey} ${row.occurrence_key}`)) return false;
    if (!calendarIds.has(row.account_id)) return true;
    const wasRead = row.provider_start_at >= window.fromMs && row.provider_start_at < window.toMs;
    return singleEvents.has(eventKey) || wasRead;
  };
  const removed = yield* readInParts(rows, (part) => part.filter(isRemoved));
  return new Set(removed.map((row) => row.id));
}
