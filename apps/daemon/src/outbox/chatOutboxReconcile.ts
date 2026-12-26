// @effect-diagnostics globalDate:off
import type { ChatSourceId } from "../adapters/chatAccountHealth.ts";
import { buildChatMessageId } from "../adapters/chatMessageStore.ts";
import { slackTsToMs } from "../adapters/slack/slackMessage.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { moveReminderLinks } from "../store/storedReminderLinks.ts";
import { buildChatClientMessageId } from "./chatClientMessageId.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "./outboxPolicy.ts";

/** The chat sources whose messages have to wait at this moment. */
export type HeldChats = () => ReadonlySet<ChatSourceId>;

/** Leaves the messages of the held chat sources out of an outbox query. */
export function withoutHeld(heldChats: HeldChats = () => new Set()): string {
  return [...heldChats()].map((source) => `AND account_id NOT LIKE '${source}:%'`).join(" ");
}

function resolveCanonicalChatItemId(
  store: StoreDb,
  row: Pick<ClaimedOutboxRow, "accountId" | "payload">,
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

/** The id a sent message has by now, given the one it had while it was waiting to be sent. */
export function findSentChatItemId(store: StoreDb, localItemId: string): string | undefined {
  const sent = sqlGet<{
    readonly accountId: string;
    readonly payloadJson: string;
    readonly providerRef: string;
  }>(
    store.db,
    `SELECT account_id AS accountId, payload_json AS payloadJson, provider_ref AS providerRef
     FROM outbox WHERE op_id = ? AND state = 'confirmed' AND provider_ref IS NOT NULL`,
    localItemId,
  );
  if (sent === undefined) return undefined;
  const payload = parseJsonSafe<Record<string, unknown>>(sent.payloadJson, {});
  return resolveCanonicalChatItemId(store, { ...sent, payload }, sent.providerRef)?.id;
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
  moveReminderLinks(store, itemId, canonical.id);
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

const OLD_SEND_MARGIN_MS = 2 * 60_000;

/** What stays the same when a text comes back. For one of only emoji or signs that is all of it. */
function readLetters(text: string): string {
  return text.replaceAll(/[^\p{L}\p{N}]+/gu, "") || text.trim();
}

/** Version 0.2.2 sent without an id, so what it sent is recognised by its text and time. */
function isOldSend(
  row: { readonly is_old: number; readonly body: string; readonly created_at: number },
  message: { readonly bodyText: string; readonly createdAtMs: number },
): boolean {
  if (row.is_old !== 1) return false;
  if (Math.abs(message.createdAtMs - row.created_at) > OLD_SEND_MARGIN_MS) return false;
  return readLetters(message.bodyText) === readLetters(row.body);
}

/** Settles messages whose confirmation got lost, once they show up in the conversation. */
export function settleArrivedChatMessages(
  store: StoreDb,
  arrived: {
    readonly source: "teams" | "slack";
    readonly accountId: string;
    readonly containerId: string;
    readonly containerExternalId: string;
    readonly isSelf: (senderSubjectId: string) => boolean;
    readonly messages: ReadonlyArray<{
      readonly externalId: string;
      readonly clientMessageId?: string | undefined;
      readonly senderSubjectId: string;
      readonly bodyText: string;
      readonly createdAtMs: number;
    }>;
  },
): boolean {
  const unsettled = sqlAll<{
    readonly id: string;
    readonly op_id: string;
    readonly is_old: number;
    readonly body: string;
    readonly created_at: number;
  }>(
    store.db,
    `SELECT o.id, o.op_id, i.snippet AS body, o.created_at,
            o.state = 'uncertain' AND json_extract(o.payload_json, '$.sendId') IS NULL AS is_old
     FROM outbox o JOIN items i ON i.id = o.op_id
     WHERE i.container_id = ? AND o.state IN ('dispatching', 'uncertain', 'failed', 'staged_no_send', 'pending_undo')`,
    arrived.containerId,
  );
  let settled = false;
  for (const row of unsettled) {
    const clientMessageId = buildChatClientMessageId(arrived.source, row.id);
    const match =
      arrived.messages.find((message) => message.clientMessageId === clientMessageId) ??
      arrived.messages.find(
        (message) => arrived.isSelf(message.senderSubjectId) && isOldSend(row, message),
      );
    if (match === undefined) continue;
    store.db
      .prepare(
        `UPDATE outbox SET state = 'confirmed', provider_ref = ?, updated_at = ? WHERE id = ?`,
      )
      .run(`${arrived.source}:${match.externalId}`, Date.now(), row.id);
    moveReminderLinks(store, row.op_id, buildChatMessageId(arrived, match.externalId));
    store.deleteItem(row.op_id);
    settled = true;
  }
  return settled;
}
