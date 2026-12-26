// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { WrittenText } from "@airdust/contracts";
import { toChatBlocks } from "@airdust/shared/writtenText";

import { requireSlackLength } from "../adapters/slack/slackWritten.ts";
import { type MessageText, readWritten } from "../outbox/writtenContent.ts";
import { findChatThreadRoot } from "./chatThreadRoot.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

export {
  deleteLocalCalendarEvent,
  setCalendarRsvp,
  upsertLocalCalendarEvent,
} from "./CalendarMutations.ts";

function persistChatAttachments(
  store: StoreDb,
  options: {
    readonly names: ReadonlyArray<string> | undefined;
    readonly accountId: string;
    readonly source: string;
    readonly itemId: string;
    readonly threadId: string;
    readonly channelId: string;
    readonly now: number;
  },
): void {
  if (options.names === undefined || options.names.length === 0) {
    return;
  }
  const insAtt = store.db.prepare(
    `INSERT INTO attachments(id, account_id, source, item_id, thread_id, container_id, filename, mime_type, size_bytes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'application/octet-stream', 4096, ?)`,
  );
  for (const name of options.names) {
    insAtt.run(
      `att-${NodeCrypto.randomUUID().slice(0, 8)}`,
      options.accountId,
      options.source,
      options.itemId,
      options.threadId,
      options.channelId,
      name,
      options.now,
    );
  }
}

/** How the person's own messages look in this account, once one was downloaded. */
function readOwnSenderLook(store: StoreDb, accountId: string) {
  return sqlGet<{
    readonly sender_name: string;
    readonly sender_initials: string;
    readonly sender_tint: string;
  }>(
    store.db,
    `SELECT sender_name, sender_initials, sender_tint FROM items
     WHERE account_id = ? AND (flags_mask & 8) != 0 AND id NOT LIKE 'msg-local-%'
     ORDER BY created_at DESC LIMIT 1`,
    accountId,
  );
}

function persistStagedChatItem(
  store: StoreDb,
  meta: {
    readonly itemId: string;
    readonly accountId: string;
    readonly source: string;
    readonly channelId: string;
    readonly channelName: string;
    readonly parentId?: string | undefined;
    readonly text: MessageText;
    readonly senderAddress: string;
    readonly willSend: boolean;
    readonly now: number;
  },
): void {
  const { body, written } = meta.text;
  const threadId = meta.parentId ?? meta.channelId;
  const self = readOwnSenderLook(store, meta.accountId);
  store.upsertItem({
    id: meta.itemId,
    accountId: meta.accountId,
    source: meta.source,
    kind: meta.parentId !== undefined ? "chat_reply" : "chat",
    threadId,
    containerId: meta.channelId,
    parentItemId: meta.parentId,
    externalId: meta.itemId,
    globalKey: meta.itemId,
    senderSubjectId: "self-local",
    senderName: self?.sender_name ?? "You",
    senderEmail: meta.senderAddress,
    senderInitials: self?.sender_initials ?? "YO",
    senderTint: self?.sender_tint ?? "e",
    createdAt: meta.now,
    subject: meta.channelName,
    snippet: body,
    bodyText: body,
    flagsMask: meta.willSend ? 8 : 8 | 64,
    bodyState: 1,
    richIr: { text: body, blocks: written && toChatBlocks(written) },
  });
}

function assertChatParentOwned(
  store: StoreDb,
  channelId: string,
  accountId: string,
  parentId?: string,
): void {
  if (parentId === undefined) return;
  if (findChatThreadRoot(store, { channelId, accountId, parentId }) === undefined) {
    throw new Error("Thread parent does not belong to the selected channel and account");
  }
}

function loadChatContainer(store: StoreDb, channelId: string) {
  const ch = sqlGet<{
    readonly account_id: string;
    readonly source: string;
    readonly name: string;
    readonly address: string | null;
  }>(
    store.db,
    `SELECT c.account_id, c.source, c.name, a.address
     FROM containers c
     LEFT JOIN accounts a ON a.id = c.account_id
     WHERE c.id = ?`,
    channelId,
  );
  if (ch === undefined) {
    throw new Error(`Unknown chat channel: ${channelId}`);
  }
  return ch;
}

/**
 * Finds what became of a text the app sends again because it did not hear back. A different text
 * takes the place of one that is about to go out, and leaves any other message as it is.
 */
function findQueuedChatMessage(store: StoreDb, sendId: string, text: MessageText) {
  const newestFirst = sqlAll<{
    readonly itemId: string;
    readonly outboxId: string;
    readonly state: string;
    readonly body: string;
    readonly written: string | null;
  }>(
    store.db,
    `SELECT op_id AS itemId, id AS outboxId, state, json_extract(payload_json, '$.body') AS body,
       json_extract(payload_json, '$.written') AS written
     FROM outbox WHERE json_extract(payload_json, '$.sendId') = ? AND state != 'cancelled'
       AND kind IN ('chat_message', 'chat_thread_reply')
     ORDER BY rowid DESC`,
    sendId,
  );
  const written = text.written === undefined ? null : JSON.stringify(text.written);
  for (const queued of newestFirst) {
    const isSameText = queued.body === text.body && queued.written === written;
    const isHeld = queued.state === "staged_no_send" || queued.state === "failed";
    const isWaiting = queued.state === "pending_undo";
    if (isSameText && !isHeld) return queued;
    if (isSameText || isWaiting) cancelStagedChatMessage(store, queued);
    if (isHeld) forgetSendId(store, queued.outboxId);
    if (!isHeld && !isWaiting) return undefined;
  }
  return undefined;
}

function forgetSendId(store: StoreDb, outboxId: string): void {
  store.db
    .prepare(`UPDATE outbox SET payload_json = json_remove(payload_json, '$.sendId') WHERE id = ?`)
    .run(outboxId);
}

/** Stages a chat message or thread reply atomically with parent ownership validation. */
export function stageChatMessage(
  store: StoreDb,
  options: MessageText & {
    readonly sendId?: string | undefined;
    readonly channelId: string;
    readonly parentId?: string | undefined;
    readonly attachmentNames?: ReadonlyArray<string> | undefined;
  },
): { readonly itemId: string; readonly outboxId: string; readonly state: string } {
  const ch = loadChatContainer(store, options.channelId);
  assertChatParentOwned(store, options.channelId, ch.account_id, options.parentId);
  if (ch.source === "slack" && options.written !== undefined) requireSlackLength(options.written);
  const now = Date.now();
  const itemId = `msg-local-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const threadId = options.parentId ?? options.channelId;
  const hasAttachments =
    options.attachmentNames !== undefined &&
    options.attachmentNames.some((name) => name.trim().length > 0);
  const senderAddress = ch.address ?? ch.name;

  return store.transaction(() => {
    const queued = options.sendId && findQueuedChatMessage(store, options.sendId, options);
    if (queued) return queued;
    persistStagedChatItem(store, {
      itemId,
      accountId: ch.account_id,
      source: ch.source,
      channelId: options.channelId,
      channelName: ch.name,
      parentId: options.parentId,
      text: options,
      senderAddress,
      willSend: store.allowSend && !hasAttachments,
      now,
    });
    persistChatAttachments(store, {
      names: options.attachmentNames,
      accountId: ch.account_id,
      source: ch.source,
      itemId,
      threadId,
      channelId: options.channelId,
      now,
    });
    const staged = store.stageOutboxAction({
      opId: itemId,
      accountId: ch.account_id,
      accountAddress: senderAddress,
      kind: options.parentId !== undefined ? "chat_thread_reply" : "chat_message",
      summary: `Post to ${ch.name}`,
      payload: { itemId, ...options },
      forceNoSend: hasAttachments,
    });
    return { itemId, outboxId: staged.id, state: staged.state };
  });
}

/** Takes back a chat message that was not delivered, and returns what was written. */
export function cancelStagedChatMessage(
  store: StoreDb,
  options: { readonly outboxId: string },
): {
  readonly cancelled: boolean;
  readonly body?: string | undefined;
  readonly written?: WrittenText | undefined;
} {
  return store.transaction(() => {
    const outbox = sqlGet<{ readonly payload_json: string; readonly kind: string }>(
      store.db,
      `SELECT payload_json, kind FROM outbox WHERE id = ?`,
      options.outboxId,
    );
    if (
      outbox === undefined ||
      (outbox.kind !== "chat_message" && outbox.kind !== "chat_thread_reply")
    ) {
      return { cancelled: false };
    }
    const cancelled = store.db
      .prepare(
        `UPDATE outbox SET state = 'cancelled', updated_at = ?
         WHERE id = ? AND state IN ('pending_undo', 'staged_no_send', 'failed', 'uncertain')`,
      )
      .run(Date.now(), options.outboxId);
    if (Number(cancelled.changes) === 0) return { cancelled: false };
    store.bumpRevision();
    const payload = parseJsonSafe<Record<string, unknown>>(outbox.payload_json, {});
    const body = typeof payload["body"] === "string" ? payload["body"] : undefined;
    const written = readWritten(payload["written"]);
    const text = { body, ...(written !== undefined && { written }) };
    const itemId = typeof payload["itemId"] === "string" ? payload["itemId"] : "";
    if (!itemId.startsWith("msg-local-")) {
      return { cancelled: true, ...text };
    }
    if (store.deleteItem(itemId)) store.bumpRevision();
    return { cancelled: true, ...text };
  });
}
