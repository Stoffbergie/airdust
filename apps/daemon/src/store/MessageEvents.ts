import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import { CalendarAttachedItem, type MessageEventView } from "@airdust/contracts";

import { listSeriesRows } from "./CalendarQueries.ts";
import { toSeriesUid } from "./meetingPayload.ts";
import { parseJsonSafe, sqlAll } from "./queryRows.ts";

const isAttachedItem = Schema.is(CalendarAttachedItem);

/** Lists the events that the messages of a conversation are kept with, the first date of each. */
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
  const rows = listSeriesRows(
    db,
    kept.map(({ event_uid }) => event_uid),
  ).toSorted((a, b) => a.start_at - b.start_at);
  return kept.flatMap(({ event_uid, item_json }) => {
    const item = parseJsonSafe<unknown>(item_json, undefined);
    const event = rows.find((row) => toSeriesUid(row.ical_uid) === event_uid);
    if (!isAttachedItem(item) || event === undefined) return [];
    const { targetId: messageId, saidTime } = item;
    return [{ messageId, saidTime, eventId: event.id, startAt: event.start_at }];
  });
}
