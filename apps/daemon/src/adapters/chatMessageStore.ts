// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { chatBodyToSearchText } from "./chatBody.ts";
import { markProjectedChatMessageDeleted } from "./chatInboxProjection.ts";
import type { ParsedChatMessage } from "./chatMessage.ts";

/** The stored conversation a batch of messages belongs to. */
export interface ChatMessageTarget {
  readonly source: "teams" | "slack";
  readonly accountId: string;
  readonly containerId: string;
  readonly containerExternalId: string;
  readonly containerName: string;
}

/** Builds the local item id of a Teams or Slack message. */
export function buildChatMessageId(
  target: Pick<ChatMessageTarget, "source" | "accountId" | "containerExternalId">,
  externalId: string,
): string {
  return `${target.source}-msg:${target.accountId}:${target.containerExternalId}:${externalId}`;
}

function fingerprintMessage(target: ChatMessageTarget, message: ParsedChatMessage): string {
  return NodeCrypto.createHash("sha256")
    .update(JSON.stringify([target.containerName, message]))
    .digest("hex")
    .slice(0, 16);
}

function readStoredFingerprint(store: StoreDb, itemId: string): string | undefined {
  return sqlGet<{ readonly provider_rev: string }>(
    store.db,
    `SELECT b.provider_rev FROM items i JOIN item_blobs b ON b.item_rowid = i.rowid WHERE i.id = ?`,
    itemId,
  )?.provider_rev;
}

function replaceMessageFiles(
  store: StoreDb,
  target: ChatMessageTarget,
  message: ParsedChatMessage,
  ids: { readonly itemId: string; readonly threadId: string },
): void {
  store.db.prepare(`DELETE FROM attachments WHERE item_id = ?`).run(ids.itemId);
  const insert = store.db.prepare(
    `INSERT OR REPLACE INTO attachments(
       id, account_id, source, item_id, thread_id, container_id, filename, mime_type,
       size_bytes, is_downloaded, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
  );
  for (const file of message.files) {
    insert.run(
      `${ids.itemId}:${file.externalId}`,
      target.accountId,
      target.source,
      ids.itemId,
      ids.threadId,
      target.containerId,
      file.name,
      file.mimeType,
      file.sizeBytes,
      message.createdAtMs,
    );
  }
}

function applyProviderFields(
  store: StoreDb,
  message: ParsedChatMessage,
  ids: { readonly itemId: string; readonly fingerprint: string },
): void {
  store.db
    .prepare(
      `UPDATE items
       SET sender_subject_id = ?, sender_name = ?, sender_initials = ?, sender_tint = ?,
           created_at = ?, edited_at = ?, reply_count = ?, reactions_json = ?
       WHERE id = ?`,
    )
    .run(
      message.senderSubjectId,
      message.senderName,
      message.senderInitials,
      message.senderTint,
      message.createdAtMs,
      message.editedAtMs ?? null,
      message.replyCount,
      JSON.stringify(message.reactions),
      ids.itemId,
    );
  store.db
    .prepare(
      `UPDATE item_blobs SET provider_rev = ?
       WHERE item_rowid = (SELECT rowid FROM items WHERE id = ?)`,
    )
    .run(ids.fingerprint, ids.itemId);
}

function storeChatMessage(
  store: StoreDb,
  target: ChatMessageTarget,
  message: ParsedChatMessage,
): boolean {
  const itemId = buildChatMessageId(target, message.externalId);
  const fingerprint = fingerprintMessage(target, message);
  if (readStoredFingerprint(store, itemId) === fingerprint) return false;
  const parentId =
    message.parentExternalId !== undefined
      ? buildChatMessageId(target, message.parentExternalId)
      : undefined;
  const threadId = parentId ?? target.containerId;
  store.upsertItem({
    id: itemId,
    accountId: target.accountId,
    source: target.source,
    kind: parentId !== undefined ? "chat_reply" : "chat",
    threadId,
    containerId: target.containerId,
    parentItemId: parentId,
    externalId: message.externalId,
    globalKey: itemId,
    senderSubjectId: message.senderSubjectId,
    senderName: message.senderName,
    senderEmail: "",
    senderInitials: message.senderInitials,
    senderTint: message.senderTint,
    createdAt: message.createdAtMs,
    subject: target.containerName,
    snippet: message.bodyText,
    bodyText: chatBodyToSearchText(message.blocks),
    flagsMask: message.isMention ? 16 : 0,
    bodyState: 1,
    richIr: { text: message.bodyText, blocks: message.blocks },
  });
  applyProviderFields(store, message, { itemId, fingerprint });
  replaceMessageFiles(store, target, message, { itemId, threadId });
  return true;
}

/** Stores new and changed messages, leaves unchanged ones alone, and returns whether any changed. */
export function storeChatMessages(
  store: StoreDb,
  target: ChatMessageTarget,
  messages: ReadonlyArray<ParsedChatMessage>,
): boolean {
  let changed = false;
  for (const message of messages) {
    if (storeChatMessage(store, target, message)) changed = true;
  }
  return changed;
}

/** Removes messages their author deleted, and returns whether any were stored here. */
export function removeChatMessages(
  store: StoreDb,
  target: ChatMessageTarget,
  externalIds: ReadonlyArray<string>,
): boolean {
  let removed = false;
  for (const externalId of externalIds) {
    const itemId = buildChatMessageId(target, externalId);
    if (!store.deleteItem(itemId)) continue;
    markProjectedChatMessageDeleted(store, target.containerId, itemId);
    removed = true;
  }
  return removed;
}

/** Finds stored messages missing from a complete page of the conversation, oldest edge included. */
export function findMissingChatMessages(
  store: StoreDb,
  target: ChatMessageTarget,
  page: {
    readonly parentExternalId?: string | undefined;
    readonly fromMs: number;
    readonly beforeMs: number;
    readonly externalIds: ReadonlySet<string>;
  },
): ReadonlyArray<string> {
  const parentId =
    page.parentExternalId !== undefined ? buildChatMessageId(target, page.parentExternalId) : null;
  const stored = sqlAll<{ readonly external_id: string }>(
    store.db,
    `SELECT external_id FROM items
     WHERE container_id = ? AND parent_item_id IS ? AND created_at >= ? AND created_at < ?
       AND id LIKE ?`,
    target.containerId,
    parentId,
    page.fromMs,
    page.beforeMs,
    `${target.source}-msg:%`,
  );
  return stored.map((row) => row.external_id).filter((id) => !page.externalIds.has(id));
}
