// @effect-diagnostics nodeBuiltinImport:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import { KnownFailure } from "@airdust/shared/app/knownFailure";
import { readPlainText, toChatBlocks } from "@airdust/shared/writing/writtenText";

import { parseJsonSafe, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { ChatFilePlace } from "../../chat/messages/chatMessage.ts";
import { quoteStoredMessage } from "../../chat/store/messages/chatQuotes.ts";
import { type OutgoingFile, parseOutgoingFiles, toOutgoingUrl } from "../outgoingFiles.ts";
import { type MessageText, readWritten } from "../writtenContent.ts";

interface QueuedChat extends MessageText {
  readonly itemId: string;
  readonly channelId: string;
  readonly parentId?: string | undefined;
  /** The message it answers, where that is quoted. */
  readonly answersId?: string | undefined;
  readonly attachments?: unknown;
  readonly attachmentNames?: unknown;
}

/** Reads the conversation a message is written in, with the account it is written from. */
export function loadChatContainer(store: StoreDb, channelId: string) {
  const ch = sqlGet<{
    readonly account_id: string;
    readonly source: string;
    readonly name: string;
    readonly address: string | null;
  }>(
    store.db,
    `SELECT c.account_id, c.source, c.name, a.address FROM containers c
     LEFT JOIN accounts a ON a.id = c.account_id WHERE c.id = ?`,
    channelId,
  );
  if (ch === undefined) throw new Error(`Unknown chat channel: ${channelId}`);
  return ch;
}

/** Adds the files that were named with a message written here. */
export function persistChatAttachments(
  store: StoreDb,
  options: {
    readonly files: ReadonlyArray<OutgoingFile>;
    readonly accountId: string;
    readonly source: string;
    readonly itemId: string;
    readonly threadId: string;
    readonly channelId: string;
    readonly now: number;
  },
): void {
  const { accountId, source, itemId, threadId, channelId, now } = options;
  const insAtt = store.db.prepare(
    `INSERT OR IGNORE INTO attachments(id, account_id, source, item_id, thread_id, container_id, filename, mime_type, size_bytes, storage_ref, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const { id, name, mimeType, sizeBytes } of options.files) {
    insAtt.run(
      `${itemId}:${id === "" ? NodeCrypto.randomUUID() : id}`,
      accountId,
      source,
      itemId,
      threadId,
      channelId,
      name,
      mimeType,
      sizeBytes,
      id === "" ? null : JSON.stringify({ url: toOutgoingUrl(id) } satisfies ChatFilePlace),
      now,
    );
  }
}

/** How many of the newest messages are read before the older ones are looked up in an index. */
const NEWEST_MESSAGES = 1000;

interface SenderLook {
  readonly sender_name: string;
  readonly sender_initials: string;
  readonly sender_tint: string;
}

/**
 * Finds how the person looks in the last message they wrote with an account. When that is long ago
 * the index of senders finds it, as reading all older messages takes long.
 */
function readOwnSenderLook(store: StoreDb, accountId: string): SenderLook | undefined {
  const older = sqlGet<{ readonly created_at: number }>(
    store.db,
    `SELECT created_at FROM items WHERE account_id = ? ORDER BY created_at DESC LIMIT 1 OFFSET ?`,
    accountId,
    NEWEST_MESSAGES,
  );
  const recentLook = sqlGet<SenderLook>(
    store.db,
    `SELECT sender_name, sender_initials, sender_tint FROM items
     WHERE account_id = ? AND created_at >= ? AND (flags_mask & 8) != 0
       AND id NOT LIKE 'msg-local-%'
     ORDER BY created_at DESC LIMIT 1`,
    accountId,
    older?.created_at ?? 0,
  );
  if (recentLook !== undefined || older === undefined) return recentLook;
  return sqlGet<SenderLook>(
    store.db,
    `SELECT sender_name, sender_initials, sender_tint FROM items WHERE rowid =
       (SELECT i.rowid FROM containers c CROSS JOIN items i ON i.container_id = c.id
        WHERE c.account_id = ? AND (i.flags_mask & 8) != 0
          AND i.rowid NOT IN (SELECT rowid FROM items WHERE id GLOB 'msg-local-*')
        ORDER BY i.created_at DESC, i.rowid LIMIT 1)`,
    accountId,
  );
}

function buildStagedBlocks(
  store: StoreDb,
  { body, written }: MessageText,
  answered: { readonly answersId?: string | undefined; readonly channelId: string },
) {
  const { answersId, channelId } = answered;
  const quote = answersId && quoteStoredMessage(store.db, answersId, channelId);
  if (!quote) return written && toChatBlocks(written);
  return [quote, ...toChatBlocks(written ?? readPlainText(body))];
}

/** Shows a message written here in its conversation, before it is sent. */
export function persistStagedChatItem(
  store: StoreDb,
  meta: {
    readonly itemId: string;
    readonly accountId: string;
    readonly source: string;
    readonly channelId: string;
    readonly channelName: string;
    readonly parentId?: string | undefined;
    readonly answersId?: string | undefined;
    readonly text: MessageText;
    readonly senderAddress: string;
    readonly willSend: boolean;
    readonly now: number;
  },
): void {
  const { body } = meta.text;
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
    globalKey: "",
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
    richIr: { text: body, blocks: buildStagedBlocks(store, meta.text, meta) },
  });
}

function readQueuedChat(store: StoreDb, outboxId: string) {
  const row = sqlGet<{
    readonly state: string;
    readonly payload_json: string;
    readonly created_at: number;
  }>(store.db, `SELECT state, payload_json, created_at FROM outbox WHERE id = ?`, outboxId);
  const message = parseJsonSafe<QueuedChat | undefined>(row?.payload_json ?? "", undefined);
  if (row === undefined || message === undefined || !message.itemId.startsWith("msg-local-")) {
    throw new KnownFailure("This message is no longer in Airdust");
  }
  return { ...row, message };
}

/** Shows a queued message in its conversation, the way it is in the outbox now. */
export function showQueuedChatMessage(store: StoreDb, outboxId: string): void {
  const { state, created_at: now, message } = readQueuedChat(store, outboxId);
  const { itemId, channelId, parentId, answersId, body, written, attachments } = message;
  const chat = loadChatContainer(store, channelId);
  const place = { itemId, channelId, accountId: chat.account_id, source: chat.source, now };
  store.deleteItem(itemId);
  persistStagedChatItem(store, {
    ...place,
    channelName: chat.name,
    parentId,
    answersId,
    text: { body, written: readWritten(written) },
    senderAddress: chat.address ?? chat.name,
    willSend: state === "pending_undo" || state === "dispatching",
  });
  const parsedFiles = parseOutgoingFiles(attachments);
  const legacyNames = Array.isArray(message.attachmentNames)
    ? message.attachmentNames.filter(
        (name): name is string => typeof name === "string" && name.length > 0,
      )
    : [];
  const files =
    parsedFiles.length > 0
      ? parsedFiles
      : legacyNames.map((name) => ({
          id: "",
          name,
          mimeType: "application/octet-stream",
          sizeBytes: 0,
        }));
  persistChatAttachments(store, { ...place, files, threadId: parentId ?? channelId });
}

/**
 * Has a queued reply go without its quote when it is sent again, as the message it quotes is gone.
 * It becomes a message of the conversation itself when nothing is left of its thread either.
 */
export function leaveOutGoneQuote(store: StoreDb, outboxId: string): void {
  store.transaction(() => {
    store.db
      .prepare(
        `UPDATE outbox SET payload_json = iif(
           EXISTS (SELECT 1 FROM items WHERE id = payload_json ->> '$.parentId'),
           json_set(payload_json, '$.isWithoutQuote', 1),
           json_remove(payload_json, '$.parentId'))
         WHERE id = ?`,
      )
      .run(outboxId);
    showQueuedChatMessage(store, outboxId);
  });
}

/**
 * Has a queued answer go out as a plain message of the conversation. An earlier try that did arrive
 * with its quote is still recognised, so that it never goes out twice.
 */
export function leaveOutQuote(store: StoreDb, outboxId: string): void {
  store.transaction(() => {
    store.db
      .prepare(
        `UPDATE outbox SET payload_json = json_replace(
           json_remove(payload_json, '$.answersId', '$.quotesId', '$.parentId'),
           '$.handedOver', json_set(payload_json -> '$.handedOver', '$.mayLackQuote', json('true')))
         WHERE id = ?`,
      )
      .run(outboxId);
    showQueuedChatMessage(store, outboxId);
  });
}

/** Takes a queued message out of its conversation. */
export function hideQueuedChatMessage(store: StoreDb, outboxId: string): void {
  store.deleteItem(readQueuedChat(store, outboxId).message.itemId);
}
