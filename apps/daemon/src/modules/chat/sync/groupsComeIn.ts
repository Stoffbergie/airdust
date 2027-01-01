// @effect-diagnostics globalDate:off
import { DAY_MS, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  chatReadUpToMs,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "../list/chatContainerMeta.ts";
import { hasChosenReach } from "../store/list/chatNotify.ts";
import { IS_GROUP_SQL } from "../store/list/groupChat.ts";
import { projectStoredUnread, type StoredConversation } from "./chatStartMode.ts";

const DONE_KEY = "groups_of_any_size_come_in";
const MOST_DAYS_BACK = 7;

interface StoredGroup extends StoredConversation {
  readonly is_included: number;
  readonly newest_ms: number | null;
}

/** From when everything comes in from a group that an older version stored. */
function readGroupFromMs(store: StoreDb, group: StoredGroup, weekAgoMs: number): number {
  const meta = readChatContainerMeta(store, group.id);
  if (meta.smallGroupFromMs !== undefined) return meta.smallGroupFromMs;
  const newestMs = group.newest_ms ?? 0;
  if (meta.notify !== undefined && hasChosenReach(meta.notify)) return newestMs;
  return Math.max(chatReadUpToMs(meta) ?? newestMs, weekAgoMs);
}

/**
 * Older versions only brought in the mentions of a group once it had more than five people. Runs
 * once per database, and brings in what is unread in those groups from the last days.
 */
export function bringInGroupsOnce(store: StoreDb): void {
  const isDone = sqlGet(store.db, `SELECT 1 FROM source_settings WHERE id = ?`, DONE_KEY);
  if (isDone !== undefined) return;
  const nowMs = Date.now();
  const weekAgoMs = nowMs - MOST_DAYS_BACK * DAY_MS;
  const groups = sqlAll<StoredGroup>(
    store.db,
    `SELECT c.id, c.source, c.account_id, c.workspace_name, c.kind, c.name, c.is_included,
            (SELECT MAX(i.created_at) FROM items i WHERE i.container_id = c.id) AS newest_ms
     FROM containers c
     WHERE c.kind = 'dm' AND ${IS_GROUP_SQL} AND IFNULL(c.meta_json ->> '$.providerMuted', 0) = 0`,
  );
  store.transaction(() => {
    for (const group of groups) {
      updateChatContainerMeta(store, group.id, {
        everyMessageFromMs: readGroupFromMs(store, group, weekAgoMs),
      });
      if (group.is_included === 1) projectStoredUnread(store, group, weekAgoMs);
    }
    store.db
      .prepare(`INSERT INTO source_settings(id, config_json, updated_at) VALUES (?, '1', ?)`)
      .run(DONE_KEY, nowMs);
  });
  if (groups.length > 0) store.bumpRevision();
}
