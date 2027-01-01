import { sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { readTimeAway } from "../../../../store/timeAway.ts";
import { findChatAppOf } from "../../../appModules.ts";
import {
  chatReadUpToMs,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "../../list/chatContainerMeta.ts";
import type { ChatMessagePage } from "../../sync/chatDriver.ts";
import {
  FLAGGED_CHAT_FLAG,
  HAS_QUOTED_THREADS_SQL,
  IS_UNREAD_REPLY_SQL,
} from "../list/shownInChannel.ts";

const REMOVED_AT_ONCE = 500;
/** What SQLite calls a store whose free pages can be returned a few at a time. */
const INCREMENTAL_AUTO_VACUUM = 2;
const FREE_PAGES_WORTH_RETURNING = 64;
const PAGES_RETURNED_AT_ONCE = 250;

export interface TrimWalk {
  readonly containerId: string;
  /** Everything before this moment is no longer kept. */
  readonly edgeMs: number;
  readonly fromMs: number;
  readonly progressMs: number;
  readonly historyChecked: boolean;
  readonly verifiedIds: Set<string>;
  readonly verifiedRootIds: Set<string>;
  readonly skippedRootIds: Set<string>;
}

/**
 * A message that something else in Airdust points at, is flagged, was never sent, or is an unread
 * reply in a thread made of quotes.
 */
const IS_NEEDED_SQL = `(i.id LIKE 'msg-local-%' OR i.external_id = ''
  OR (i.flags_mask & ${String(FLAGGED_CHAT_FLAG)}) != 0
  OR ((i.flags_mask & 8) = 0 AND EXISTS (SELECT 1 FROM containers c
    WHERE c.id = i.container_id AND ${HAS_QUOTED_THREADS_SQL} AND ${IS_UNREAD_REPLY_SQL}))
  OR EXISTS (SELECT 1 FROM reminder_links r WHERE r.item_id = i.id)
  OR EXISTS (SELECT 1 FROM inbox_items n WHERE n.thread_id = i.id OR n.target_id = i.id)
  OR EXISTS (SELECT 1 FROM outbox o WHERE o.state NOT IN ('confirmed', 'cancelled')
    AND json_extract(o.payload_json, '$.parentId') = i.id))`;

/** Whether the account and conversation of a chat container are still enabled. */
export function isTrimAccountEnabled(store: StoreDb, containerId: string): boolean {
  const row = sqlGet<{ readonly enabled: number }>(
    store.db,
    `SELECT 1 AS enabled FROM containers c JOIN accounts a ON a.id = c.account_id
     WHERE c.id = ? AND a.enabled = 1 AND c.is_included = 1`,
    containerId,
  );
  return row?.enabled === 1;
}

/** Computes the newest timestamp before which messages in `containerId` may be trimmed. */
export function readTrimEdge(
  store: StoreDb,
  containerId: string,
  sinceMs: number,
  alwaysKept: number,
): number | undefined {
  const lastKept = sqlGet<{ readonly created_at: number }>(
    store.db,
    `SELECT created_at FROM items WHERE container_id = ? AND parent_item_id IS NULL
     ORDER BY created_at DESC LIMIT 1 OFFSET ?`,
    containerId,
    alwaysKept - 1,
  );
  const readUpToMs = chatReadUpToMs(readChatContainerMeta(store, containerId));
  if (lastKept === undefined || readUpToMs === undefined) return undefined;
  const awayFromMs = readTimeAway(store)?.fromMs ?? Infinity;
  return Math.min(sinceMs, lastKept.created_at, readUpToMs, awayFromMs);
}

/** Whether `containerId` has any root messages strictly older than `ms`. */
export function hasTrimMessagesBefore(store: StoreDb, containerId: string, ms: number): boolean {
  const older = sqlGet(
    store.db,
    `SELECT 1 FROM items WHERE container_id = ? AND +parent_item_id IS NULL AND created_at < ?
     LIMIT 1`,
    containerId,
    ms,
  );
  return older !== undefined;
}

/** Whether Teams or Slack returned every root stored in this stretch, collecting verified ids. */
export function isAllTrimHistoryPresent(
  store: StoreDb,
  current: TrimWalk,
  page: ChatMessagePage,
): boolean {
  const returned = page.messages.map((message) => message.externalId);
  for (const id of returned) current.verifiedIds.add(id);
  const missing = sqlGet(
    store.db,
    `SELECT 1 FROM items i
     WHERE i.container_id = ? AND +i.parent_item_id IS NULL
       AND i.created_at >= ? AND i.created_at < ? AND i.id NOT LIKE 'msg-local-%'
       AND i.external_id NOT IN (SELECT value FROM json_each(?)) LIMIT 1`,
    current.containerId,
    page.completeFromMs,
    current.fromMs,
    JSON.stringify(returned),
  );
  return missing === undefined;
}

/** Finds the next candidate thread root before `edgeMs` that still has unverified replies. */
export function findNextUnverifiedThreadRoot(
  store: StoreDb,
  current: TrimWalk,
): { readonly id: string; readonly external_id: string } | undefined {
  for (;;) {
    const handled = JSON.stringify([...current.skippedRootIds, ...current.verifiedRootIds]);
    const candidates = sqlAll<{ readonly id: string; readonly external_id: string }>(
      store.db,
      `SELECT i.id, i.external_id FROM items i
       WHERE i.container_id = ?1 AND +i.parent_item_id IS NULL AND i.created_at < ?2
         AND NOT ${IS_NEEDED_SQL}
         AND EXISTS (SELECT 1 FROM items reply WHERE reply.parent_item_id = i.id)
         AND NOT EXISTS (SELECT 1 FROM items reply WHERE reply.parent_item_id = i.id
           AND (reply.created_at >= ?2 OR ${IS_NEEDED_SQL.replaceAll("i.", "reply.")}))
         AND i.id NOT IN (SELECT value FROM json_each(?3))
       ORDER BY i.created_at DESC LIMIT 100`,
      current.containerId,
      current.edgeMs,
      handled,
    );
    if (candidates.length === 0) return undefined;
    for (const root of candidates) {
      const replies = sqlAll<{ readonly external_id: string }>(
        store.db,
        `SELECT external_id FROM items WHERE parent_item_id = ?`,
        root.id,
      );
      const hasUnverified = replies.some(
        (reply) => reply.external_id === "" || !current.verifiedIds.has(reply.external_id),
      );
      if (hasUnverified) return root;
      current.verifiedRootIds.add(root.id);
    }
  }
}

/**
 * Makes the file of the store smaller by a small part of what was removed from it. To do all of it
 * at once would hold up everything else for seconds. A store made before this could be done in
 * parts keeps its size, and uses the space again for what comes in.
 */
export function returnFreeSpace(store: StoreDb): void {
  const pages = sqlGet<{ readonly free: number; readonly mode: number }>(
    store.db,
    `SELECT freelist_count AS free, auto_vacuum AS mode
     FROM pragma_freelist_count, pragma_auto_vacuum`,
  );
  const canReturnParts = pages?.mode === INCREMENTAL_AUTO_VACUUM;
  if (!canReturnParts || pages.free < FREE_PAGES_WORTH_RETURNING) return;
  try {
    store.db.exec(`PRAGMA incremental_vacuum(${String(PAGES_RETURNED_AT_ONCE)})`);
  } catch (error) {
    process.stderr.write(`[airdustd] could not make the store smaller: ${String(error)}\n`);
  }
}

/** Removes whole verified threads, excluding any root whose replies were not verified. */
export function removeVerifiedTrimBatch(store: StoreDb, current: TrimWalk): boolean {
  const { containerId, edgeMs, skippedRootIds, verifiedRootIds } = current;
  const roots = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT i.id FROM items i
     WHERE i.container_id = ?1 AND +i.parent_item_id IS NULL AND i.created_at < ?2
       AND NOT ${IS_NEEDED_SQL}
       AND NOT EXISTS (SELECT 1 FROM items reply WHERE reply.parent_item_id = i.id
         AND (reply.created_at >= ?2 OR ${IS_NEEDED_SQL.replaceAll("i.", "reply.")}))
       AND i.id NOT IN (SELECT value FROM json_each(?3))
       AND (NOT EXISTS (SELECT 1 FROM items reply WHERE reply.parent_item_id = i.id)
         OR i.id IN (SELECT value FROM json_each(?4)))
     ORDER BY i.created_at DESC LIMIT ?5`,
    containerId,
    edgeMs,
    JSON.stringify([...skippedRootIds]),
    JSON.stringify([...verifiedRootIds]),
    REMOVED_AT_ONCE,
  );
  if (roots.length > 0) {
    let deletedAny = false;
    store.transaction(() => {
      for (const { id } of roots) {
        const replies = sqlAll<{ readonly id: string; readonly external_id: string }>(
          store.db,
          `SELECT id, external_id FROM items WHERE parent_item_id = ?`,
          id,
        );
        const hasUnverifiedReply = replies.some(
          (reply) => reply.external_id === "" || !current.verifiedIds.has(reply.external_id),
        );
        if (hasUnverifiedReply) {
          skippedRootIds.add(id);
          continue;
        }
        for (const reply of replies) store.deleteItem(reply.id);
        store.deleteItem(id);
        deletedAny = true;
      }
      if (deletedAny) {
        const { completeFromMs, cleanedFromMs } = readChatContainerMeta(store, containerId);
        if (completeFromMs !== undefined && completeFromMs < edgeMs) {
          updateChatContainerMeta(store, containerId, {
            completeFromMs: edgeMs,
            cleanedFromMs: Math.min(completeFromMs, cleanedFromMs ?? Infinity),
          });
        }
        findChatAppOf(containerId)?.noteTrimmed?.(store, containerId);
      }
    });
    if (deletedAny) store.bumpRevision();
  }
  return roots.length < REMOVED_AT_ONCE;
}
