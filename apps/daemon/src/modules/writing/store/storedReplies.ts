import type { DatabaseSync } from "node:sqlite";

import { sqlGet } from "../../../store/queryRows.ts";

/** Tells whether any reply of a thread is stored, leaving out those not sent yet. */
export function hasStoredReplies(db: DatabaseSync, parentId: string): boolean {
  const reply = sqlGet(
    db,
    `SELECT 1 FROM items WHERE parent_item_id = ? AND id NOT LIKE 'msg-local-%' LIMIT 1`,
    parentId,
  );
  return reply !== undefined;
}

/** Tells whether a message has replies, in its thread or as messages that start by quoting it. */
export function isAnswered(db: DatabaseSync, containerId: string, itemId: string): boolean {
  const quoting = sqlGet(
    db,
    `SELECT 1 FROM items
     WHERE container_id = ? AND (answers_item_id IS NOT NULL OR parent_item_id IS NOT NULL)
       AND answers_item_id = ? AND id NOT LIKE 'msg-local-%' LIMIT 1`,
    containerId,
    itemId,
  );
  return quoting !== undefined || hasStoredReplies(db, itemId);
}

/** Has search go over the answers that quote a message, once its words are gone or back. */
export function queueQuotesForSearch(db: DatabaseSync, containerId: string, itemId: string): void {
  db.prepare(
    `INSERT OR IGNORE INTO search_reindex_queue(item_rowid)
     SELECT rowid FROM items
     WHERE container_id = ? AND (answers_item_id IS NOT NULL OR parent_item_id IS NOT NULL)
       AND answers_item_id = ?`,
  ).run(containerId, itemId);
}
