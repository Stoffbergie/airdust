// @effect-diagnostics globalDate:off
import type { ChatSourceId } from "@airdust/contracts";

import { parseJsonSafe, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { slackTsToMs } from "../../chat/slackTime.ts";
import { buildChatMessageId } from "../../chat/store/messages/chatMessageStore.ts";
import { moveReminderLinks } from "../../reminders/store/storedReminderLinks.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "../outboxPolicy.ts";
import { buildChatClientMessageId } from "./chatClientMessageId.ts";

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
): { readonly id: string; readonly externalId: string; readonly sentAtMs?: number } | undefined {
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
  if (providerRef.startsWith("whatsapp:")) {
    const externalId = providerRef.slice("whatsapp:".length);
    const place = { source: "whatsapp", accountId: row.accountId } as const;
    const id = buildChatMessageId(
      { ...place, containerExternalId: container.external_id },
      externalId,
    );
    return { id, externalId };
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

/** Moves a reply that went out without a quote into the conversation itself, as Teams shows it. */
function moveOutOfThread(store: StoreDb, itemId: string): void {
  store.db
    .prepare(
      `UPDATE items SET kind = 'chat', thread_id = container_id, parent_item_id = NULL WHERE id = ?`,
    )
    .run(itemId);
  store.db.prepare(`UPDATE attachments SET thread_id = container_id WHERE item_id = ?`).run(itemId);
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
  if (outcome.status === "uncertain") return;
  if (outcome.status === "failed") {
    store.db.prepare(`UPDATE items SET flags_mask = flags_mask | 64 WHERE id = ?`).run(itemId);
    return;
  }
  const canonical = resolveCanonicalChatItemId(store, row, outcome.providerRef);
  if (canonical === undefined) return;
  const sentAtMs = canonical.sentAtMs ?? outcome.sentAtMs ?? null;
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
  if (row.payload["isWithoutQuote"] === 1) moveOutOfThread(store, itemId);
  store.db
    .prepare(
      `UPDATE items SET id = ?, external_id = ?, created_at = COALESCE(?, created_at),
                        flags_mask = flags_mask & ~64, answers_item_id = parent_item_id
       WHERE id = ?`,
    )
    .run(canonical.id, canonical.externalId, sentAtMs, itemId);
  store.db
    .prepare(
      `UPDATE attachments SET item_id = ?, created_at = COALESCE(?, created_at), storage_ref = NULL WHERE item_id = ?`,
    )
    .run(canonical.id, sentAtMs, itemId);
  store.db
    .prepare(
      `UPDATE items SET reply_count = reply_count + 1
       WHERE id = (SELECT parent_item_id FROM items WHERE id = ?)`,
    )
    .run(canonical.id);
}

/** Lists the uploads an earlier try to send a message has kept. */
export function readUploadedFiles(payload: Record<string, unknown>): Array<string> {
  const ids = payload["uploadedFileIds"];
  return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
}

/**
 * Keeps which uploads belong to a message, before Slack shows it to anyone. Tells whether the
 * message is still being sent, as it may have turned up in the conversation by now.
 */
export function rememberUploadedFiles(
  store: StoreDb,
  outboxId: string,
  fileIds: ReadonlyArray<string>,
): boolean {
  const kept = store.db
    .prepare(
      `UPDATE outbox SET payload_json = json_set(payload_json, '$.uploadedFileIds', json(?))
       WHERE id = ? AND state = 'dispatching'`,
    )
    .run(JSON.stringify(fileIds), outboxId);
  return kept.changes > 0;
}

/** Drops saved Slack upload ids once Slack definitively rejected sharing them. */
export function clearUploadedFiles(store: StoreDb, outboxId: string): void {
  store.db
    .prepare(
      `UPDATE outbox SET payload_json = json_remove(payload_json, '$.uploadedFileIds')
       WHERE id = ? AND state = 'dispatching'`,
    )
    .run(outboxId);
}

const OLD_SEND_MARGIN_MS = 2 * 60_000;

/** What stays the same when a text comes back. For one of only emoji or signs that is all of it. */
function toComparableText(text: string): string {
  return text.replaceAll(/[^\p{L}\p{N}]+/gu, "") || text.trim();
}

/**
 * Version 0.2.2 sent without an id, so what it sent is recognised by its text and time. It did not
 * send with WhatsApp yet.
 */
function isOldSend(
  row: { readonly is_old: number; readonly body: string; readonly created_at: number },
  message: { readonly bodyText: string; readonly createdAtMs: number },
): boolean {
  if (row.is_old !== 1) return false;
  if (Math.abs(message.createdAtMs - row.created_at) > OLD_SEND_MARGIN_MS) return false;
  const expected = toComparableText(row.body);
  return expected.length > 0 && toComparableText(message.bodyText) === expected;
}

interface ArrivedChatMessage {
  readonly externalId: string;
  readonly clientMessageId?: string | undefined;
  readonly parentExternalId?: string | undefined;
  readonly senderSubjectId: string;
  readonly bodyText: string;
  readonly createdAtMs: number;
  readonly files: ReadonlyArray<{ readonly externalId: string }>;
}

interface UnsettledChatRow {
  readonly id: string;
  readonly op_id: string;
  readonly is_old: number;
  readonly body: string;
  readonly created_at: number;
  readonly uploaded_ids: string | null;
  readonly parent_item_id: string | null;
  readonly parent_external_id: string | null;
}

function expectedParentExternalId(
  row: UnsettledChatRow,
  arrived: { readonly source: ChatSourceId; readonly containerId: string },
): string | null {
  if (row.parent_external_id !== null) return row.parent_external_id;
  if (row.parent_item_id === null) return null;
  const prefix = `${arrived.source}-msg:${arrived.containerId}:`;
  return row.parent_item_id.startsWith(prefix) ? row.parent_item_id.slice(prefix.length) : null;
}

function matchesThread(
  row: UnsettledChatRow,
  message: ArrivedChatMessage,
  arrived: { readonly source: ChatSourceId; readonly containerId: string },
): boolean {
  if (row.parent_item_id === null) return message.parentExternalId === undefined;
  const parentExt = expectedParentExternalId(row, arrived);
  return parentExt !== null && message.parentExternalId === parentExt;
}

function findArrivedMatch(
  arrived: {
    readonly source: ChatSourceId;
    readonly containerId: string;
    readonly isSelf: (senderSubjectId: string) => boolean;
    readonly messages: ReadonlyArray<ArrivedChatMessage>;
  },
  row: UnsettledChatRow,
): ArrivedChatMessage | undefined {
  const clientMessageId = buildChatClientMessageId(arrived.source, row.id);
  const uploadedIds = new Set(parseJsonSafe<ReadonlyArray<string>>(row.uploaded_ids ?? "", []));
  return (
    arrived.messages.find((message) => message.clientMessageId === clientMessageId) ??
    arrived.messages.find(
      (message) =>
        matchesThread(row, message, arrived) &&
        message.files.some((file) => uploadedIds.has(file.externalId)),
    ) ??
    arrived.messages.find(
      (message) =>
        arrived.source !== "whatsapp" &&
        arrived.isSelf(message.senderSubjectId) &&
        isOldSend(row, message),
    )
  );
}

/** Settles messages whose confirmation got lost, once they show up in the conversation. */
export function settleArrivedChatMessages(
  store: StoreDb,
  arrived: {
    readonly source: ChatSourceId;
    readonly accountId: string;
    readonly containerId: string;
    readonly containerExternalId: string;
    readonly isSelf: (senderSubjectId: string) => boolean;
    readonly messages: ReadonlyArray<ArrivedChatMessage>;
  },
): boolean {
  const unsettled = sqlAll<UnsettledChatRow>(
    store.db,
    `SELECT o.id, o.op_id, json_extract(o.payload_json, '$.uploadedFileIds') AS uploaded_ids,
            i.snippet AS body, o.created_at, i.parent_item_id,
            parent.external_id AS parent_external_id,
            o.state = 'uncertain'
              AND json_extract(o.payload_json, '$.sendId') IS NULL
              AND json_extract(o.payload_json, '$.draftId') IS NULL
              AND coalesce(json_array_length(o.payload_json, '$.attachments'), 0) = 0 AS is_old
     FROM outbox o
     CROSS JOIN items i ON i.id = o.op_id
     LEFT JOIN items parent ON parent.id = i.parent_item_id
     WHERE i.container_id = ? AND o.state IN ('dispatching', 'uncertain', 'failed', 'staged_no_send', 'pending_undo')
     ORDER BY i.created_at, i.rowid`,
    arrived.containerId,
  );
  let settled = false;
  for (const row of unsettled) {
    const match = findArrivedMatch(arrived, row);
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
