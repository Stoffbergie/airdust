import type { RefusedMailMove } from "@airdust/contracts";

import { parseJsonSafe, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { setAbsentInboxItemState, setInboxItemState } from "../../inbox/store/InboxMutations.ts";
import type { MailChange, MailTargetFolder, MailWritebackAction } from "../../mailApp.ts";
import type { StoredMailIdentity } from "../store/mailIdentity.ts";

type WritebackAspect = "read" | "readOthers" | "flag" | "move";

/** One Apple Mail change waiting to be made, naming the exact messages it was asked for. */
export type QueuedMailWriteback = MailChange & {
  readonly rowid: number;
  readonly inboxId: string;
  readonly aspect: WritebackAspect;
  readonly messages: ReadonlyArray<StoredMailIdentity>;
  readonly attempts: number;
};

const ASPECT_BY_ACTION: Readonly<Record<MailWritebackAction, WritebackAspect>> = {
  markRead: "read",
  markUnread: "read",
  flag: "flag",
  unflag: "flag",
  trash: "move",
  archive: "move",
  folder: "move",
};

type NewMailWriteback = MailChange & {
  readonly inboxId: string;
  readonly messages: ReadonlyArray<StoredMailIdentity>;
  readonly runAt: number;
};

function insertWaiting(store: StoreDb, aspect: WritebackAspect, entry: NewMailWriteback): void {
  store.db
    .prepare(
      `INSERT OR REPLACE INTO mail_writeback(
         inbox_id, aspect, action, row_ids_json, folder_json, state, run_at, attempts
       ) VALUES (?, ?, ?, ?, ?, 'waiting', ?, 0)`,
    )
    .run(
      entry.inboxId,
      aspect,
      entry.action,
      JSON.stringify(entry.messages),
      entry.action === "folder" ? JSON.stringify(entry.folder) : null,
      entry.runAt,
    );
}

function keepReadsOfOtherMessages(store: StoreDb, unread: NewMailWriteback): void {
  const reads = sqlGet<{ readonly row_ids_json: string }>(
    store.db,
    `SELECT row_ids_json FROM mail_writeback WHERE inbox_id = ? AND action = 'markRead'`,
    unread.inboxId,
  );
  if (reads === undefined) return;
  const unreadIds = new Set(unread.messages.map((message) => message.external_id));
  const messages = parseJsonSafe<Array<StoredMailIdentity>>(reads.row_ids_json, []).filter(
    (message) => !unreadIds.has(message.external_id),
  );
  dropReadsOfOtherMessages(store, unread.inboxId);
  if (messages.length === 0) return;
  const { inboxId, runAt } = unread;
  insertWaiting(store, "readOthers", { action: "markRead", inboxId, messages, runAt });
}

function dropReadsOfOtherMessages(store: StoreDb, inboxId: string): void {
  store.db
    .prepare(`DELETE FROM mail_writeback WHERE inbox_id = ? AND aspect = 'readOthers'`)
    .run(inboxId);
}

/**
 * Queues a change, replacing an earlier one of the same kind for the same thread. Marking a message
 * unread leaves read marks that are still waiting for the rest of its thread in place.
 */
export function enqueueMailWriteback(store: StoreDb, entry: NewMailWriteback): void {
  if (entry.action === "markRead") dropReadsOfOtherMessages(store, entry.inboxId);
  if (entry.action === "markUnread") keepReadsOfOtherMessages(store, entry);
  insertWaiting(store, ASPECT_BY_ACTION[entry.action], entry);
}

const NO_FOLDER: MailTargetFolder = { name: "", path: [], isNew: false };

function readChange(action: string, folderJson: string | null): MailChange {
  if (action !== "folder") return { action: action as Exclude<MailWritebackAction, "folder"> };
  return { action, folder: parseJsonSafe<MailTargetFolder>(folderJson, NO_FOLDER) };
}

/** Takes the next due change and marks it running, so an undo can tell it is too late. */
export function claimDueMailWriteback(
  store: StoreDb,
  nowMs: number,
): QueuedMailWriteback | undefined {
  const row = sqlGet<{
    readonly rowid: number;
    readonly inbox_id: string;
    readonly aspect: string;
    readonly action: string;
    readonly row_ids_json: string;
    readonly folder_json: string | null;
    readonly attempts: number;
  }>(
    store.db,
    `SELECT rowid, inbox_id, aspect, action, row_ids_json, folder_json, attempts FROM mail_writeback
     WHERE state = 'waiting' AND run_at <= ? ORDER BY run_at ASC LIMIT 1`,
    nowMs,
  );
  if (row === undefined) return undefined;
  store.db.prepare(`UPDATE mail_writeback SET state = 'running' WHERE rowid = ?`).run(row.rowid);
  return {
    ...readChange(row.action, row.folder_json),
    rowid: row.rowid,
    inboxId: row.inbox_id,
    aspect: row.aspect as WritebackAspect,
    messages: parseJsonSafe<Array<StoredMailIdentity>>(row.row_ids_json, []),
    attempts: row.attempts,
  };
}

/**
 * Closes a running change. A move out of the inbox stays recorded, with when it finished, until the
 * next sync.
 */
export function completeMailWriteback(
  store: StoreDb,
  entry: QueuedMailWriteback,
  finishedAt: number,
): void {
  store.db
    .prepare(
      `UPDATE mail_writeback SET state = 'moved', run_at = ?
       WHERE rowid = ? AND aspect = 'move' AND state = 'running'
         AND folder_json ->> '$.backFrom' IS NULL AND inbox_id IN (
           SELECT inbox_id FROM local_triage_intent WHERE state IN ('archived', 'deleted')
         )`,
    )
    .run(finishedAt, entry.rowid);
  dropMailWriteback(store, entry);
}

/** Forgets a change Apple Mail was given, whether or not it went through. */
export function dropMailWriteback(store: StoreDb, entry: QueuedMailWriteback): void {
  store.db
    .prepare(`DELETE FROM mail_writeback WHERE rowid = ? AND state = 'running'`)
    .run(entry.rowid);
}

/** Gives up on a running change. A move puts its thread back in the inbox until the user is told. */
export function giveUpMailWriteback(store: StoreDb, entry: QueuedMailWriteback): void {
  if (entry.aspect !== "move") {
    dropMailWriteback(store, entry);
    return;
  }
  store.transaction(() => refuseMailMove(store, entry.rowid));
}

/**
 * Marks a move as refused, unless its thread was snoozed or settled since, which then stands. A
 * refused move back is always told, and leaves its thread the place it was given.
 */
function refuseMailMove(store: StoreDb, rowid: number): void {
  store.db
    .prepare(
      `DELETE FROM mail_writeback
       WHERE rowid = ? AND folder_json ->> '$.backFrom' IS NULL AND inbox_id IN (
         SELECT inbox_id FROM local_triage_intent WHERE state IN ('snoozed', 'settled'))`,
    )
    .run(rowid);
  const refused = sqlGet<{ readonly inbox_id: string; readonly backFrom: string | null }>(
    store.db,
    `UPDATE mail_writeback SET state = 'refused'
     WHERE rowid = ? AND state IN ('waiting', 'running')
     RETURNING inbox_id, folder_json ->> '$.backFrom' AS backFrom`,
    rowid,
  );
  if (refused === undefined || refused.backFrom !== null) return;
  const place = { id: refused.inbox_id, state: "open" } as const;
  if (setInboxItemState(store, place) === undefined) setAbsentInboxItemState(store, place);
}

/**
 * Hands over the refused moves the user has not been told about, each of them once. One whose
 * thread Apple Mail has yet to read into a rebuilt index is kept until the thread is back.
 */
export function takeRefusedMailMoves(store: StoreDb): Array<RefusedMailMove> {
  return store.transaction(() => {
    const refused = sqlAll<{
      readonly action: RefusedMailMove["action"];
      readonly sender: string;
      readonly folderName: string | null;
    }>(
      store.db,
      `SELECT IIF(w.folder_json ->> '$.backFrom' IS NULL, w.action, 'back') AS action,
         IFNULL(i.sender, w.folder_json ->> '$.backFrom') AS sender,
         w.folder_json ->> '$.name' AS folderName
       FROM mail_writeback w LEFT JOIN inbox_items i ON i.id = w.inbox_id
       WHERE w.state = 'refused' AND (i.id IS NOT NULL OR w.folder_json ->> '$.backFrom' IS NOT NULL)`,
    );
    store.db
      .prepare(
        `DELETE FROM mail_writeback WHERE state = 'refused'
           AND (inbox_id IN (SELECT id FROM inbox_items)
             OR inbox_id NOT IN (SELECT inbox_id FROM mail_moved_conversations))`,
      )
      .run();
    return refused.map((move) => ({ ...move, folderName: move.folderName ?? undefined }));
  });
}

/** The folder that a conversation is waiting to be moved to. */
export function readWaitingMailFolder(
  store: StoreDb,
  inboxId: string,
): MailTargetFolder | undefined {
  const row = sqlGet<{ readonly folder_json: string }>(
    store.db,
    `SELECT folder_json FROM mail_writeback WHERE inbox_id = ? AND aspect = 'move'
       AND action = 'folder' AND state = 'waiting' AND folder_json ->> '$.backFrom' IS NULL`,
    inboxId,
  );
  return row && parseJsonSafe<MailTargetFolder>(row.folder_json, NO_FOLDER);
}

/** Who the mail is from that the inbox shows for a conversation, or nothing when it shows none. */
export function readMailSender(store: StoreDb, inboxId: string): string | undefined {
  const sql = `SELECT sender FROM inbox_items WHERE id = ?`;
  return sqlGet<{ readonly sender: string }>(store.db, sql, inboxId)?.sender;
}

/** Whether a change is for a thread Apple Mail has yet to read into a rebuilt index. */
export function isAwaitingThread(store: StoreDb, entry: QueuedMailWriteback): boolean {
  const awaited = sqlGet(
    store.db,
    `SELECT 1 FROM mail_writeback
     WHERE rowid = ? AND inbox_id IN (SELECT inbox_id FROM mail_moved_conversations)
       AND inbox_id NOT IN (SELECT id FROM inbox_items)`,
    entry.rowid,
  );
  return awaited !== undefined;
}

/** Puts a running change back to be tried again at `runAt`. */
export function retryMailWriteback(
  store: StoreDb,
  entry: QueuedMailWriteback,
  next: { readonly runAt: number; readonly attempts: number },
): void {
  store.db
    .prepare(
      `UPDATE mail_writeback SET state = 'waiting', run_at = ?, attempts = ?
       WHERE rowid = ? AND state = 'running'`,
    )
    .run(next.runAt, next.attempts, entry.rowid);
}

/** Requeues changes a previous run was in the middle of when it stopped. */
export function resumeInterruptedMailWriteback(store: StoreDb): void {
  store.db.prepare(`UPDATE mail_writeback SET state = 'waiting' WHERE state = 'running'`).run();
}

/**
 * Drops every change that has not reached Apple Mail yet, except what was read or marked unread. A
 * thread on its way to a folder comes back to the inbox and the user is told, because Apple Mail
 * still has it there. Says whether there was one.
 */
export function discardWaitingMailWriteback(store: StoreDb): boolean {
  return store.transaction(() => {
    const folderMoves = sqlAll<{ readonly rowid: number }>(
      store.db,
      `SELECT rowid FROM mail_writeback WHERE state = 'waiting' AND action = 'folder'`,
    );
    for (const { rowid } of folderMoves) refuseMailMove(store, rowid);
    store.db
      .prepare(
        `DELETE FROM mail_writeback WHERE state = 'waiting' AND aspect NOT IN ('read', 'readOthers')`,
      )
      .run();
    return folderMoves.length > 0;
  });
}

/** Reads when the next waiting change is due. */
export function nextMailWritebackAt(store: StoreDb): number | undefined {
  const row = sqlGet<{ readonly run_at: number | null }>(
    store.db,
    `SELECT MIN(run_at) AS run_at FROM mail_writeback WHERE state = 'waiting'`,
  );
  return row?.run_at ?? undefined;
}

/**
 * Cancels a move that has not happened, unless a reply has brought its thread back since. Returns
 * false when Apple Mail already has it. A move back to the inbox stays.
 */
export function cancelMailMove(store: StoreDb, inboxId: string): boolean {
  store.db
    .prepare(
      `DELETE FROM mail_writeback WHERE inbox_id = ? AND aspect = 'move'
         AND folder_json ->> '$.backFrom' IS NULL AND (state = 'refused' OR state = 'waiting'
           AND inbox_id NOT IN (
             SELECT id FROM inbox_items WHERE state NOT IN ('archived', 'deleted')))`,
    )
    .run(inboxId);
  const remaining = sqlGet<{ readonly state: string }>(
    store.db,
    `SELECT state FROM mail_writeback WHERE inbox_id = ? AND aspect = 'move'
       AND folder_json ->> '$.backFrom' IS NULL AND state <> 'waiting'`,
    inboxId,
  );
  return remaining === undefined;
}

/** Forgets the move of a thread that Apple Mail has not been given yet. */
export function dropWaitingMailMove(store: StoreDb, inboxId: string): void {
  store.db
    .prepare(
      `DELETE FROM mail_writeback
       WHERE inbox_id = ? AND aspect = 'move' AND state = 'waiting'`,
    )
    .run(inboxId);
}

/** Forgets a finished move once new mail has brought its thread back. */
export function forgetFinishedMailMove(store: StoreDb, inboxId: string): void {
  store.db
    .prepare(
      `DELETE FROM mail_writeback WHERE inbox_id = ? AND aspect = 'move' AND state = 'moved'`,
    )
    .run(inboxId);
}

/** Whether a move that Apple Mail reported as done has not been checked in its index yet. */
export function hasFinishedMailMoves(store: StoreDb): boolean {
  const sql = `SELECT 1 FROM mail_writeback WHERE aspect = 'move' AND state = 'moved' LIMIT 1`;
  return sqlGet(store.db, sql) !== undefined;
}

/**
 * Clears finished moves and shows mail that is still in the inbox, once Apple Mail has written its
 * index after the move. Until then the index has the mail where it was. Returns whether any were.
 */
export function settleFinishedMailMoves(store: StoreDb, indexWrittenAt: number): boolean {
  const finished = `SELECT inbox_id FROM mail_writeback
    WHERE aspect = 'move' AND state = 'moved'
      AND (run_at < ? OR inbox_id NOT IN (SELECT id FROM inbox_items))`;
  store.db
    .prepare(
      `UPDATE local_triage_intent SET state = 'open', snoozed_until = NULL, snooze_label = NULL
       WHERE inbox_id IN (${finished})`,
    )
    .run(indexWrittenAt);
  store.db
    .prepare(`UPDATE inbox_items SET state = 'open', rev = rev + 1 WHERE id IN (${finished})`)
    .run(indexWrittenAt);
  const cleared = store.db
    .prepare(`DELETE FROM mail_writeback WHERE aspect = 'move' AND inbox_id IN (${finished})`)
    .run(indexWrittenAt);
  return cleared.changes > 0;
}
