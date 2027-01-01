import type { DatabaseSync } from "node:sqlite";

import { sqlAll } from "../../../../store/queryRows.ts";
import { describeChatDelivery } from "./chatDelivery.ts";
import { type ChatClock, formatChatDayLabel } from "./chatTimeLabels.ts";

type OrderedRow = Parameters<typeof describeChatDelivery>[0] & {
  readonly id: string;
  readonly container_id: string;
  readonly created_at: number;
};

const isUndelivered = (row: OrderedRow) => describeChatDelivery(row) !== undefined;

/** When the delivered messages of a chat were written here, by the id Teams or Slack gave them. */
function readWrittenTimes(db: DatabaseSync, channelId: string): ReadonlyMap<string, number> {
  const sent = sqlAll<{ readonly sent_id: string; readonly created_at: number }>(
    db,
    `SELECT substr(provider_ref, instr(provider_ref, ':') + 1) AS sent_id, created_at
     FROM outbox
     WHERE state = 'confirmed' AND kind IN ('chat_message', 'chat_thread_reply')
       AND json_extract(payload_json, '$.channelId') = ?`,
    channelId,
  );
  return new Map(sent.map((row) => [row.sent_id, row.created_at]));
}

/**
 * Keeps own messages in the order they were written, with the moment each one stands at. A
 * delivered one gets a later time from Teams or Slack, which would put it below those written after
 * it that are still on their way.
 */
export function keepWrittenOrder<Row extends OrderedRow>(
  db: DatabaseSync,
  rows: ReadonlyArray<Row>,
  clock: ChatClock,
): ReadonlyArray<{ readonly row: Row; readonly at: number }> {
  if (!rows.some(isUndelivered)) return rows.map((row) => ({ row, at: row.created_at }));
  const writtenTimes = readWrittenTimes(db, rows[0]?.container_id ?? "");
  const delivered = rows.flatMap(({ id, created_at: at }) => {
    const writtenAt = writtenTimes.get(id.slice(id.lastIndexOf(":") + 1));
    return writtenAt === undefined ? [] : [{ at, writtenAt }];
  });
  const readPlace = (row: Row) => {
    if (!isUndelivered(row)) return row.created_at;
    const day = formatChatDayLabel(row.created_at, clock);
    const writtenBefore = delivered.filter(
      ({ at, writtenAt }) => writtenAt < row.created_at && formatChatDayLabel(at, clock) === day,
    );
    return Math.max(row.created_at, ...writtenBefore.map(({ at }) => at));
  };
  return rows
    .map((row) => ({ row, at: readPlace(row) }))
    .toSorted((a, b) => a.at - b.at || Number(isUndelivered(a.row)) - Number(isUndelivered(b.row)));
}
