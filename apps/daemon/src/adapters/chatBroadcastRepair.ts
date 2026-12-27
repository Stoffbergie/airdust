// @effect-diagnostics globalDate:off
import type { ChatBodyBlock } from "@airdust/contracts";

import { decodeLosslessBlob } from "../store/blobCodec.ts";
import { COMES_TO_INBOX_SQL } from "../store/chatNotify.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { ChatDriver } from "./chatDriver.ts";

const BROADCAST_MENTION_TEXT = /^(?:@?(?:here|channel|everyone|all)|everyone|all)$/i;

/** Settles an unflagged open chat inbox row whose target message no longer qualifies for Inbox. */
export function settleUnqualifiedChatInboxRow(store: StoreDb, containerId: string): boolean {
  const inboxId = `chat-inbox:${containerId}`;
  const row = sqlGet<{ readonly target_id: string }>(
    store.db,
    `SELECT target_id FROM inbox_items WHERE id = ? AND state = 'open' AND flagged = 0`,
    inboxId,
  );
  if (row === undefined) return false;
  const targetExists = sqlGet<{ readonly ok: number }>(
    store.db,
    `SELECT 1 AS ok FROM items WHERE id = ?`,
    row.target_id,
  );
  if (targetExists === undefined) return false;
  const stillQualifies = sqlGet<{ readonly ok: number }>(
    store.db,
    `SELECT 1 AS ok FROM items i JOIN containers c ON c.id = i.container_id
     WHERE i.id = ? AND ${COMES_TO_INBOX_SQL}`,
    row.target_id,
  );
  if (stillQualifies !== undefined) return false;
  const result = store.db
    .prepare(
      `UPDATE inbox_items SET state = 'settled', rev = rev + 1
       WHERE id = ? AND state = 'open' AND flagged = 0`,
    )
    .run(inboxId);
  return Number(result.changes) > 0;
}

function isBroadcastOnlyBlocks(
  blocks: ReadonlyArray<ChatBodyBlock> | undefined,
  isSelf: (id: string) => boolean,
): boolean {
  if (blocks === undefined) return false;
  let sawBroadcast = false;
  for (const block of blocks) {
    for (const span of block.spans) {
      if (span.mention !== true) continue;
      if (span.personId !== undefined && isSelf(span.personId)) return false;
      if (BROADCAST_MENTION_TEXT.test(span.text.trim())) sawBroadcast = true;
    }
  }
  return sawBroadcast;
}

/**
 * Clears legacy broadcast-only mention flags (`@here`/`@channel`/`@everyone`) across stored items
 * and settles any affected unflagged open Inbox rows once per account.
 */
export function repairLegacyBroadcastMentions(store: StoreDb, driver: ChatDriver): boolean {
  const cursorKey = `chat_broadcast_mention_v1:${driver.accountId}`;
  const done = sqlGet<{ readonly cursor_value: string }>(
    store.db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    driver.accountId,
    cursorKey,
  );
  if (done !== undefined) return false;
  const rows = sqlAll<{
    readonly id: string;
    readonly container_id: string;
    readonly rich_codec: number;
    readonly rich_ir_blob: Uint8Array;
  }>(
    store.db,
    `SELECT i.id, i.container_id, b.rich_codec, b.rich_ir_blob
     FROM items i
     JOIN item_blobs b ON b.item_rowid = i.rowid
     WHERE i.account_id = ? AND (i.flags_mask & 16) != 0`,
    driver.accountId,
  );
  let changed = false;
  store.transaction(() => {
    const affectedContainers = new Set<string>();
    const clearFlag = store.db.prepare(
      `UPDATE items SET flags_mask = flags_mask & ~16 WHERE id = ?`,
    );
    for (const row of rows) {
      const decoded = decodeLosslessBlob(row.rich_codec, row.rich_ir_blob) as {
        readonly blocks?: ReadonlyArray<ChatBodyBlock>;
      };
      if (!isBroadcastOnlyBlocks(decoded.blocks, driver.isSelf)) continue;
      if (Number(clearFlag.run(row.id).changes) > 0) {
        changed = true;
        affectedContainers.add(row.container_id);
      }
    }
    for (const containerId of affectedContainers) {
      if (settleUnqualifiedChatInboxRow(store, containerId)) changed = true;
    }
    store.db
      .prepare(
        `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
         VALUES (?, ?, 'done', ?)
         ON CONFLICT(account_id, container_id) DO UPDATE SET cursor_value = excluded.cursor_value`,
      )
      .run(driver.accountId, cursorKey, Date.now());
  });
  return changed;
}
