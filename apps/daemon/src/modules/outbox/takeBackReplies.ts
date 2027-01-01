// @effect-diagnostics globalDate:off
import { parseJsonSafe, sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { returnToDraft } from "../agents/store/drafts/draftApprovals.ts";
import { findRefusal } from "./sendPermission.ts";
import { SENDS_AT_SQL } from "./sendTimes.ts";
import { NEVER_CONNECTED } from "./waitingForNetwork.ts";

interface UnsentReplyRow {
  readonly id: string;
  readonly account_id: string;
  readonly kind: string;
  readonly state: string;
  readonly sends_at: number;
  readonly payload_json: string;
}

/** Holds a queued invite of an event that is in the calendar, so that only the person sends it. */
function holdInvite(store: StoreDb, outboxId: string, refusal: string): void {
  store.db
    .prepare(
      `UPDATE outbox SET state = 'failed', provider_ref = ?, updated_at = ?
       WHERE id = ? AND state = 'pending_undo'`,
    )
    .run(refusal, Date.now(), outboxId);
  store.bumpRevision();
}

/**
 * Has what connections send by themselves wait for the person again as a draft, unless it is still
 * queued and nothing speaks against it. So such a reply is never held or failed. What was due
 * before a moment can be taken back as well. An event that is in the calendar while its invite is
 * not sent stays held, because the person has to know that nobody was invited.
 */
export function takeBackAgentReplies(
  store: StoreDb,
  { dueBefore = 0 }: { readonly dueBefore?: number } = {},
): void {
  const unsent = sqlAll<UnsentReplyRow>(
    store.db,
    `SELECT id, account_id, kind, state, ${SENDS_AT_SQL} AS sends_at, payload_json FROM outbox
     WHERE state IN ('pending_undo', 'staged_no_send', 'failed')
       AND payload_json ->> '$.sentByAgent' = 1
       AND (state = 'pending_undo' OR payload_json ->> '$.made' IS NULL)`,
  );
  for (const { id, account_id: accountId, kind, ...row } of unsent) {
    const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
    const refusal = findRefusal(store, { id, accountId, kind, payload });
    const isQueued = row.state === "pending_undo" && row.sends_at >= dueBefore;
    if (isQueued && refusal === undefined) continue;
    if (payload["made"] !== undefined) {
      holdInvite(store, id, refusal ?? NEVER_CONNECTED);
      continue;
    }
    store.transaction(() => {
      store.cancelOutboxEntry(id);
      returnToDraft(store, payload);
    });
    store.bumpRevision();
  }
}
