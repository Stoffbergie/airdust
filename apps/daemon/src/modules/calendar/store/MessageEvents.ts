import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import { CalendarAttachedItem, type MessageEventView } from "@airdust/contracts";

import { parseJsonSafe, sqlAll } from "../../../store/queryRows.ts";
import { type CalendarRowSql, listSeriesRows } from "./CalendarQueries.ts";
import { toSeriesUid } from "./meetingPayload.ts";

const isAttachedItem = Schema.is(CalendarAttachedItem);

/**
 * Lists the events that the messages of a conversation are kept with, the first date of each. A
 * copy in an account that is switched off only counts when there is no other.
 */
export function queryMessageEvents(db: DatabaseSync, channelId: string): Array<MessageEventView> {
  const kept = sqlAll<{ readonly event_uid: string; readonly item_json: string }>(
    db,
    `SELECT event_uid, item_json FROM calendar_attached_items
     WHERE json_extract(item_json, '$.kind') = 'channel'
       AND json_extract(item_json, '$.channelId') = ?
     ORDER BY event_uid, position`,
    channelId,
  );
  if (kept.length === 0) return [];
  const accounts = sqlAll<{ readonly id: string }>(db, `SELECT id FROM accounts WHERE enabled = 1`);
  const enabledIds = new Set(accounts.map(({ id }) => id));
  const isOff = (row: CalendarRowSql) => Number(!enabledIds.has(row.account_id));
  const seriesUids = kept.map(({ event_uid }) => event_uid);
  const rows = listSeriesRows(db, seriesUids)
    .filter((row) => row.is_cancelled !== 1)
    .toSorted((a, b) => isOff(a) - isOff(b) || a.start_at - b.start_at);
  return kept.flatMap(({ event_uid, item_json }) => {
    const item = parseJsonSafe<unknown>(item_json, undefined);
    const event = rows.find((row) => toSeriesUid(row.ical_uid) === event_uid);
    if (!isAttachedItem(item) || event === undefined) return [];
    const { targetId: messageId, saidTime } = item;
    return [{ messageId, saidTime, eventId: event.id, startAt: event.start_at }];
  });
}
