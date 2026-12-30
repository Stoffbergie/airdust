import { returnToDraft } from "../store/draftApprovals.ts";
import { parseJsonSafe, sqlAll } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { findRefusal } from "./sendPermission.ts";

interface UnsentReplyRow {
  readonly id: string;
  readonly account_id: string;
  readonly kind: string;
  readonly state: string;
  readonly created_at: number;
  readonly payload_json: string;
}

/**
 * Has what connections send by themselves wait for the person again as a draft, unless it is still
 * queued and nothing speaks against it. So such a reply is never held or failed. What was queued
 * before a moment can be taken back as well. An event that is in the calendar while its invite is
 * not sent stays held, because the person has to know that nobody was invited.
 */
export function takeBackAgentReplies(
  store: StoreDb,
  { queuedBefore = 0 }: { readonly queuedBefore?: number } = {},
): void {
  const unsent = sqlAll<UnsentReplyRow>(
    store.db,
    `SELECT id, account_id, kind, state, created_at, payload_json FROM outbox
     WHERE state IN ('pending_undo', 'staged_no_send', 'failed')
       AND payload_json ->> '$.sentByAgent' = 1
       AND payload_json ->> '$.made' IS NULL`,
  );
  for (const { id, account_id: accountId, kind, ...row } of unsent) {
    const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
    const isQueued = row.state === "pending_undo" && row.created_at >= queuedBefore;
    if (isQueued && findRefusal(store, { id, accountId, kind, payload }) === undefined) continue;
    store.transaction(() => {
      store.cancelOutboxEntry(id);
      returnToDraft(store, payload);
    });
    store.bumpRevision();
  }
}
