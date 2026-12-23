import type { DatabaseSync } from "node:sqlite";

import { sqlGet } from "./queryRows.ts";

/** Tells whether any reply of a thread is stored, leaving out those not sent yet. */
export function hasStoredReplies(db: DatabaseSync, parentId: string): boolean {
  const reply = sqlGet(
    db,
    `SELECT 1 FROM items WHERE parent_item_id = ? AND id NOT LIKE 'msg-local-%' LIMIT 1`,
    parentId,
  );
  return reply !== undefined;
}
