import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import { CalendarAttachedItem, type CalendarEventView } from "@airdust/contracts";

import { toSeriesUid } from "./meetingPayload.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

const MAX_ITEMS = 20;
const isAttachedItem = Schema.is(CalendarAttachedItem);

interface KeptRow {
  readonly account_id: string;
  readonly item_json: string;
  readonly is_shown: number;
}

/**
 * Whether a thing kept with an event can be seen: its account is on, its chat is not hidden or
 * left, and the mail was not deleted.
 */
const IS_SHOWN_SQL = `(
  kept.account_id IN (SELECT id FROM accounts WHERE enabled = 1)
  AND (json_extract(item_json, '$.source') NOT IN ('teams', 'slack') OR EXISTS (
    SELECT 1 FROM containers
    WHERE id = json_extract(item_json, '$.channelId') AND account_id = kept.account_id
      AND is_included = 1))
  AND (json_extract(item_json, '$.source') <> 'mail'
    OR json_extract(item_json, '$.targetId') NOT IN (
      SELECT id FROM inbox_items WHERE state = 'deleted'
      UNION SELECT inbox_id FROM local_triage_intent WHERE state = 'deleted')))`;

function listKeptRows(db: DatabaseSync, eventUid: string): Array<KeptRow> {
  return sqlAll<KeptRow>(
    db,
    `SELECT account_id, item_json, ${IS_SHOWN_SQL} AS is_shown
     FROM calendar_attached_items kept WHERE event_uid = ? ORDER BY position`,
    eventUid,
  );
}

/** Lists what was kept with an event, as far as it can still be seen elsewhere in Airdust. */
export function queryAttachedItems(
  db: DatabaseSync,
  event: Pick<CalendarEventView, "icalUid">,
): Array<CalendarAttachedItem> {
  return listKeptRows(db, toSeriesUid(event.icalUid))
    .filter((row) => row.is_shown === 1)
    .map((row) => parseJsonSafe<unknown>(row.item_json, undefined))
    .filter(isAttachedItem);
}

/**
 * Changes what is kept with an event, for every date of one that repeats. What could not be seen
 * was not on screen, so it stays.
 */
export function setAttachedItems(
  store: StoreDb,
  event: Pick<CalendarEventView, "icalUid">,
  items: ReadonlyArray<CalendarAttachedItem>,
): void {
  if (items.length > MAX_ITEMS) throw new Error("An event can keep 20 things at most");
  const uid = toSeriesUid(event.icalUid);
  store.transaction(() => {
    const hidden = listKeptRows(store.db, uid).filter((row) => row.is_shown !== 1);
    store.db.prepare(`DELETE FROM calendar_attached_items WHERE event_uid = ?`).run(uid);
    const insert = store.db.prepare(
      `INSERT INTO calendar_attached_items(event_uid, position, account_id, item_json)
       VALUES (?, ?, ?, ?)`,
    );
    const rows = [
      ...items.map((item) => ({ account_id: item.accountId, item_json: JSON.stringify(item) })),
      ...hidden,
    ];
    for (const [position, row] of rows.entries()) {
      insert.run(uid, position, row.account_id, row.item_json);
    }
  });
  store.bumpRevision();
}

/** Keeps what belongs to an event with it when the event gets another id. */
export function moveAttachedItems(db: DatabaseSync, fromUid: string, toUid: string): void {
  db.prepare(`UPDATE OR REPLACE calendar_attached_items SET event_uid = ? WHERE event_uid = ?`).run(
    toSeriesUid(toUid),
    toSeriesUid(fromUid),
  );
}

/** A calendar server can give an event its own id later, and what was kept with it goes along. */
export function followNewUid(db: DatabaseSync, eventRowId: string, icalUid: string): void {
  const stored = sqlGet<{ readonly ical_uid: string }>(
    db,
    `SELECT ical_uid FROM calendar_events WHERE id = ? AND ical_uid <> ?`,
    eventRowId,
    icalUid,
  );
  if (stored !== undefined && icalUid !== "") moveAttachedItems(db, stored.ical_uid, icalUid);
}
