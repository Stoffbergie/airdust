import type { DatabaseSync } from "node:sqlite";

import type { ChannelLatestView } from "@airdust/contracts";

import { sqlAll } from "../../../../store/queryRows.ts";
import {
  describeLastMessage,
  LAST_MESSAGE_COLUMNS_SQL,
  type LastMessageRow,
} from "./ChatListQuery.ts";
import { SHOWN_IN_CHANNEL_SQL } from "./shownInChannel.ts";

/**
 * Reads the newest message of every channel, also one that never came to the inbox. Replies in a
 * thread are left out, as the channel itself does not show them.
 */
export function queryChannelsLatest(db: DatabaseSync): Array<ChannelLatestView> {
  const rows = sqlAll<LastMessageRow & { readonly id: string; readonly last_ms: number }>(
    db,
    `SELECT c.id, ${LAST_MESSAGE_COLUMNS_SQL}
     FROM containers c
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     JOIN items m ON m.rowid = (
       SELECT i.rowid FROM items i WHERE i.container_id = c.id AND (i.flags_mask & 64) = 0
         AND ${SHOWN_IN_CHANNEL_SQL}
       ORDER BY i.created_at DESC LIMIT 1)
     WHERE c.kind = 'channel' AND c.is_included = 1`,
  );
  return rows.map((row) => ({
    chatId: row.id,
    atMs: row.last_ms,
    preview: describeLastMessage(row, true),
  }));
}
