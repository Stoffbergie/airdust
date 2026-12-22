// @effect-diagnostics globalDate:off
import { slackTsToMs } from "../adapters/slack/slackMessage.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { buildChatClientMessageId } from "./chatClientMessageId.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "./outboxPolicy.ts";

/** Leaves the messages for Teams and Slack out of an outbox query. */
export const WITHOUT_CHAT_FILTER = `AND account_id NOT LIKE 'teams:%' AND account_id NOT LIKE 'slack:%'`;

function resolveCanonicalChatItemId(
  store: StoreDb,
  row: ClaimedOutboxRow,
  providerRef: string,
): { readonly id: string; readonly externalId: string; readonly sentAtMs: number } | undefined {
  const channelId = typeof row.payload["channelId"] === "string" ? row.payload["channelId"] : "";
  const container =
    channelId.length > 0
      ? sqlGet<{ readonly external_id: string }>(
          store.db,
          `SELECT external_id FROM containers WHERE id = ?`,
          channelId,
        )
      : undefined;
  if (container === undefined || row.accountId.length === 0) return undefined;
  if (providerRef.startsWith("teams:")) {
    const ext = providerRef.slice("teams:".length);
    return {
      id: `teams-msg:${row.accountId}:${container.external_id}:${ext}`,
      externalId: ext,
      sentAtMs: Number(ext),
    };
  }
  if (providerRef.startsWith("slack:")) {
    const ext = providerRef.slice("slack:".length);
    return {
      id: `slack-msg:${row.accountId}:${container.external_id}:${ext}`,
      externalId: ext,
      sentAtMs: slackTsToMs(ext),
    };
  }
  return undefined;
}

/** Reconciles a local staged chat placeholder item after terminal outbox delivery. */
export function reconcileChatOutboxItem(
  store: StoreDb,
  row: ClaimedOutboxRow,
  outcome: OutboxDeliveryOutcome,
): void {
  if (row.kind !== "chat_message" && row.kind !== "chat_thread_reply") return;
  const itemId = typeof row.payload["itemId"] === "string" ? row.payload["itemId"] : "";
  if (!itemId.startsWith("msg-local-")) return;
  if (outcome.status !== "confirmed") {
    store.db.prepare(`UPDATE items SET flags_mask = flags_mask | 64 WHERE id = ?`).run(itemId);
    return;
  }
  const canonical = resolveCanonicalChatItemId(store, row, outcome.providerRef);
  if (canonical === undefined) return;
  const exists = sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT id FROM items WHERE id = ?`,
    canonical.id,
  );
  if (exists !== undefined) {
    store.deleteItem(itemId);
    return;
  }
  store.db
    .prepare(
      `UPDATE items SET id = ?, external_id = ?, global_key = ?, created_at = ?,
                        flags_mask = flags_mask & ~64
       WHERE id = ?`,
    )
    .run(canonical.id, canonical.externalId, canonical.id, canonical.sentAtMs, itemId);
  store.db
    .prepare(
      `UPDATE items SET reply_count = reply_count + 1
       WHERE id = (SELECT parent_item_id FROM items WHERE id = ?)`,
    )
    .run(canonical.id);
}

/** Settles messages whose confirmation got lost, once they show up in the conversation. */
export function settleArrivedChatMessages(
  store: StoreDb,
  arrived: {
    readonly source: "teams" | "slack";
    readonly containerId: string;
    readonly messages: ReadonlyArray<{
      readonly externalId: string;
      readonly clientMessageId?: string | undefined;
    }>;
  },
): boolean {
  const unsettled = sqlAll<{ readonly id: string; readonly op_id: string }>(
    store.db,
    `SELECT o.id, o.op_id FROM outbox o JOIN items i ON i.id = o.op_id
     WHERE i.container_id = ? AND o.state IN ('dispatching', 'uncertain', 'failed', 'staged_no_send', 'pending_undo')`,
    arrived.containerId,
  );
  let settled = false;
  for (const row of unsettled) {
    const clientMessageId = buildChatClientMessageId(arrived.source, row.id);
    const match = arrived.messages.find((message) => message.clientMessageId === clientMessageId);
    if (match === undefined) continue;
    store.db
      .prepare(
        `UPDATE outbox SET state = 'confirmed', provider_ref = ?, updated_at = ? WHERE id = ?`,
      )
      .run(`${arrived.source}:${match.externalId}`, Date.now(), row.id);
    store.deleteItem(row.op_id);
    settled = true;
  }
  return settled;
}
