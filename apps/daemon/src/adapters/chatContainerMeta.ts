import { parseJsonSafe, sqlGet } from "../store/queryRows.ts";
import { READ_FLAG } from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";

/** What the sync remembers about one Teams or Slack conversation, kept in `containers.meta_json`. */
export interface ChatContainerMeta {
  readonly workspaceTeamId?: string | undefined;
  /** Provider's marker for the newest activity already downloaded. */
  readonly activityKey?: string | undefined;
  readonly latestMs?: number | undefined;
  /** Moment of the newest message while it is known from the list but not downloaded yet. */
  readonly undownloadedMs?: number | undefined;
  /** How far the person has read in Teams or Slack itself. */
  readonly providerReadMs?: number | undefined;
  /** How far the person has read in Airdust. */
  readonly localReadMs?: number | undefined;
  /** Taken as read while neither place says: everything from before the account was first synced. */
  readonly assumedReadMs?: number | undefined;
  /** Moment of the last message whose inbox row was read or put away before a newer one came. */
  readonly inboxDoneMs?: number | undefined;
  /** Moment of the last message whose inbox row was put away before a newer one came. */
  readonly inboxPutAwayMs?: number | undefined;
  /** Moment of the last message outside a thread whose inbox row was done before a newer one came. */
  readonly inboxReadMs?: number | undefined;
  /** Stored messages have no gaps between these two moments. */
  readonly completeFromMs?: number | undefined;
  readonly completeToMs?: number | undefined;
  /** Moment back to which unread messages were looked for beyond the first page. */
  readonly unreadSearchedFromMs?: number | undefined;
  /** When no changed thread was left to read. */
  readonly threadsReadAtMs?: number | undefined;
}

/** Reads what the sync remembers about a conversation. */
export function readChatContainerMeta(store: StoreDb, containerId: string): ChatContainerMeta {
  const row = sqlGet<{ readonly meta_json: string }>(
    store.db,
    `SELECT meta_json FROM containers WHERE id = ?`,
    containerId,
  );
  return parseJsonSafe<ChatContainerMeta>(row?.meta_json, {});
}

/** Updates part of what the sync remembers about a conversation. */
export function updateChatContainerMeta(
  store: StoreDb,
  containerId: string,
  patch: ChatContainerMeta,
): void {
  const next = { ...readChatContainerMeta(store, containerId), ...patch };
  store.db
    .prepare(`UPDATE containers SET meta_json = ? WHERE id = ?`)
    .run(JSON.stringify(next), containerId);
}

/** Remembers whether an inbox row was read or put away, before it moves on to a newer message. */
export function noteInboxRowLeft(store: StoreDb, containerId: string, inboxId: string): void {
  const row = sqlGet<{
    readonly target_id: string;
    readonly arrived_at: number;
    readonly thread_id: string;
    readonly unread: number;
    readonly is_put_away: number;
  }>(
    store.db,
    `SELECT target_id, arrived_at, thread_id, unread,
            state NOT IN ('open', 'snoozed') AS is_put_away
     FROM inbox_items WHERE id = ?`,
    inboxId,
  );
  if (row === undefined) return;
  const isUnread = row.is_put_away === 0 && row.unread === 1;
  store.db
    .prepare(`UPDATE items SET flags_mask = (flags_mask & ~?1) | IIF(?2, 0, ?1) WHERE id = ?3`)
    .run(READ_FLAG, isUnread ? 1 : 0, row.target_id);
  if (isUnread) return;
  updateChatContainerMeta(store, containerId, { inboxDoneMs: row.arrived_at });
  if (row.is_put_away === 1) {
    updateChatContainerMeta(store, containerId, { inboxPutAwayMs: row.arrived_at });
  }
  if (row.thread_id === containerId) {
    updateChatContainerMeta(store, containerId, { inboxReadMs: row.arrived_at });
  }
}

/** The latest moment the person has read up to, in either place, or else the assumed one. */
export function chatReadUpToMs(meta: ChatContainerMeta): number | undefined {
  const known = [meta.providerReadMs, meta.localReadMs].filter((ms) => ms !== undefined);
  return known.length > 0 ? Math.max(...known) : meta.assumedReadMs;
}
