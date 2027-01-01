import type { DatabaseSync } from "node:sqlite";

import { sqlGet } from "../../../../store/queryRows.ts";

/**
 * SQL that is true when conversation `c` is a group chat, which is stored under its own id because
 * it is with nobody in particular. Older versions stored a Teams chat with one person that way too,
 * and so is a Slack one while it is not known who it is with.
 */
export const IS_GROUP_SQL = `(c.external_id NOT LIKE '%@unq.gbl.spaces' AND c.external_id NOT GLOB 'D*'
  AND EXISTS (SELECT 1 FROM identity_endpoints e
              WHERE e.account_id = c.account_id AND e.value_norm = c.external_id AND e.dm_id = c.id))`;

/** SQL that is true when conversation `c` is switched on and is one of more than two people. */
export const IS_SHOWN_SHARED_CHAT_SQL = `(c.is_included = 1
  AND (c.kind = 'channel' OR (c.kind = 'dm' AND ${IS_GROUP_SQL})))`;

/** Tells whether a stored conversation is a group chat, so neither a channel nor a direct message. */
export function isGroupChat(db: DatabaseSync, containerId: string): boolean {
  const sql = `SELECT 1 FROM containers c WHERE c.id = ? AND ${IS_GROUP_SQL}`;
  return sqlGet(db, sql, containerId) !== undefined;
}
