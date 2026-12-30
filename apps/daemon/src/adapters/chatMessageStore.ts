// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { ChatSourceId } from "@airdust/contracts";

import { FROM_APP_FLAG, FROM_WORKFLOW_FLAG } from "../store/chatAuthorId.ts";
import { hasOutdatedReactions, showWaitingReaction } from "../store/chatReactions.ts";
import { addOwnEmoji } from "../store/ownEmoji.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import { readAnsweredExternalId } from "../store/quotedThreads.ts";
import { DELETED_FLAG, MENTION_FLAG, SELF_FLAG, UNNAMED_FLAG } from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { dropMessageFiles, readChatSearchText } from "../store/voiceWords.ts";
import { type ParsedChatMessage, UNNAMED_PERSON } from "./chatMessage.ts";
import { readKeptMention, readStoredMessage, settleReplyRead } from "./chatStoredMessage.ts";

const ALSO_IN_CHANNEL_FLAG = 128;

const NOT_DOWNLOADED_REV = "1";
const CAME_WITH_CHANNEL = "channel:";

/**
 * Picks the replies, with their blob as `b`, that were downloaded with their thread. One sent from
 * here or downloaded with the channel does not tell whether the replies before it are here too.
 */
export const CAME_WITH_THREAD_SQL = `b.provider_rev != '${NOT_DOWNLOADED_REV}'
  AND b.provider_rev NOT LIKE '${CAME_WITH_CHANNEL}%'`;

/** The stored conversation a batch of messages belongs to. */
export interface ChatMessageTarget {
  readonly source: ChatSourceId;
  readonly accountId: string;
  readonly containerId: string;
  readonly containerExternalId: string;
  readonly containerName: string;
  readonly isSelf: (senderSubjectId: string) => boolean;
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
    .update(JSON.stringify([target.containerName, { ...message, cameWithChannel: undefined }]))
    .digest("hex")
    .slice(0, 16);
}

function buildRevision(
  target: ChatMessageTarget,
  message: ParsedChatMessage,
  storedRevision = NOT_DOWNLOADED_REV,
): string {
  const fingerprint = fingerprintMessage(target, message);
  const hasNotComeWithThread =
    storedRevision === NOT_DOWNLOADED_REV || storedRevision.startsWith(CAME_WITH_CHANNEL);
  return message.cameWithChannel === true && hasNotComeWithThread
    ? `${CAME_WITH_CHANNEL}${fingerprint}`
    : fingerprint;
}

function replaceMessageFiles(
  store: StoreDb,
  target: ChatMessageTarget,
  message: ParsedChatMessage,
  ids: { readonly itemId: string; readonly threadId: string },
): void {
  const insert = store.db.prepare(
    `INSERT OR REPLACE INTO attachments(
       id, account_id, source, item_id, thread_id, container_id, filename, mime_type,
       size_bytes, is_downloaded, storage_ref, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      file.place.url === undefined ? 0 : 1,
      JSON.stringify(file.place),
      message.createdAtMs,
    );
  }
}

function applyProviderFields(
  store: StoreDb,
  message: ParsedChatMessage,
  ids: {
    readonly itemId: string;
    readonly revision: string;
    readonly answeredId: string | undefined;
  },
): void {
  store.db
    .prepare(
      `UPDATE items
       SET sender_subject_id = ?, sender_name = ?, sender_initials = ?, sender_tint = ?,
           created_at = ?, edited_at = ?, reply_count = ?, reactions_json = ?, answers_item_id = ?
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
      ids.answeredId ?? null,
      ids.itemId,
    );
  store.db
    .prepare(
      `UPDATE item_blobs SET provider_rev = ?
       WHERE item_rowid = (SELECT rowid FROM items WHERE id = ?)`,
    )
    .run(ids.revision, ids.itemId);
  if (message.isDeleted !== true) showWaitingReaction(ids.itemId);
}

function buildFlags(message: ParsedChatMessage, isSelf: boolean): number {
  const mention = message.isMention ? MENTION_FLAG : 0;
  const alsoInChannel = message.isAlsoInChannel === true ? ALSO_IN_CHANNEL_FLAG : 0;
  const unnamed = message.unnamedSource === undefined ? 0 : UNNAMED_FLAG;
  const fromApp = message.app === undefined ? 0 : FROM_APP_FLAG;
  const fromWorkflow = message.app === "workflow" ? FROM_WORKFLOW_FLAG : 0;
  const self = isSelf ? SELF_FLAG : 0;
  const deleted = message.isDeleted === true ? DELETED_FLAG : 0;
  return mention | alsoInChannel | unnamed | fromApp | fromWorkflow | self | deleted;
}

function storeChatMessage(
  store: StoreDb,
  target: ChatMessageTarget,
  message: ParsedChatMessage,
): boolean {
  const itemId = buildChatMessageId(target, message.externalId);
  const stored = readStoredMessage(store, itemId);
  const revision = buildRevision(target, message, stored?.revision);
  const isUnchanged = stored?.revision === revision;
  if (isUnchanged && !hasOutdatedReactions(store, itemId, message.reactions)) return false;
  const parentId =
    message.parentExternalId !== undefined
      ? buildChatMessageId(target, message.parentExternalId)
      : (stored?.parentId ?? undefined);
  const answered = readAnsweredExternalId(message.blocks);
  const answeredId = answered === undefined ? undefined : buildChatMessageId(target, answered);
  const threadId = parentId ?? target.containerId;
  const isSelf = target.isSelf(message.senderSubjectId);
  if (stored !== undefined) settleReplyRead(store, itemId, message, stored);
  dropMessageFiles(store.db, itemId, message.files);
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
    bodyText: readChatSearchText(store.db, itemId, message),
    flagsMask: buildFlags(message, isSelf) | readKeptMention(message, stored),
    bodyState: 1,
    richIr: {
      text: message.bodyText,
      blocks: message.blocks,
      links: message.links,
      buttons: message.buttons,
      senderPictureUrl: message.senderPictureUrl,
    },
    sourceRaw: message.unnamedSource,
  });
  applyProviderFields(store, message, { itemId, revision, answeredId });
  replaceMessageFiles(store, target, message, { itemId, threadId });
  addOwnEmoji(store.db, target.accountId, message.ownEmoji ?? []);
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

/**
 * Finds stored messages missing from a complete page of the conversation, oldest edge included. The
 * plus sign keeps SQLite from looking through the messages of every other conversation, which have
 * no parent either.
 */
export function findMissingChatMessages(
  store: StoreDb,
  target: ChatMessageTarget,
  page: {
    readonly parentExternalId?: string | undefined;
    /** Whether the page holds the replies next to the messages they are for. */
    readonly includesReplies?: boolean;
    readonly fromMs: number;
    readonly beforeMs: number;
    readonly externalIds: ReadonlySet<string>;
  },
): ReadonlyArray<string> {
  const parentId =
    page.parentExternalId !== undefined ? buildChatMessageId(target, page.parentExternalId) : null;
  const parentColumn = parentId === null ? "+parent_item_id" : "parent_item_id";
  const isOnPage = page.includesReplies === true ? "?2 IS NULL" : `${parentColumn} IS ?2`;
  const stored = sqlAll<{ readonly external_id: string }>(
    store.db,
    `SELECT external_id FROM items
     WHERE container_id = ?1 AND ${isOnPage} AND created_at >= ?3 AND created_at < ?4
       AND id LIKE ?5`,
    target.containerId,
    parentId,
    page.fromMs,
    page.beforeMs,
    `${target.source}-msg:%`,
  );
  return stored.map((row) => row.external_id).filter((id) => !page.externalIds.has(id));
}

/**
 * Counts the replies stored under each message, and returns whether any count changed. Slack also
 * sends a count, which can be higher than what is stored here; the others do not.
 */
export function refreshReplyCounts(
  store: StoreDb,
  target: ChatMessageTarget,
  messages: ReadonlyArray<ParsedChatMessage>,
): boolean {
  const stored = `(SELECT count(*) FROM items c
    WHERE c.parent_item_id = items.id AND c.id NOT LIKE 'msg-local-%')`;
  const recountDownloaded = store.db.prepare(
    `UPDATE items SET reply_count = MAX(?1, ${stored})
     WHERE id = ?2 AND reply_count != MAX(?1, ${stored})`,
  );
  const changes = messages
    .filter((message) => message.parentExternalId === undefined)
    .map((message) =>
      recountDownloaded.run(message.replyCount, buildChatMessageId(target, message.externalId)),
    );
  const recountRest = store.db.prepare(
    `UPDATE items SET reply_count = ${stored}
     WHERE container_id = ? AND parent_item_id IS NULL
       AND (reply_count < ${stored} OR (source != 'slack' AND reply_count > ${stored}))`,
  );
  changes.push(recountRest.run(target.containerId));
  return changes.some((result) => Number(result.changes) > 0);
}

/** Counts one reply less, because Slack's own count is not asked for again after a deletion. */
export function countDeletedReply(store: StoreDb, replyItemId: string): void {
  store.db
    .prepare(
      `UPDATE items SET reply_count = reply_count - 1
       WHERE id = (SELECT parent_item_id FROM items WHERE id = ?) AND reply_count > 0`,
    )
    .run(replyItemId);
}

/** Finds the name someone last wrote under in an account. Teams puts their id at the end of a link. */
export function findStoredSenderName(
  store: StoreDb,
  accountId: string,
  subjectId: string | undefined,
): string | undefined {
  if (subjectId === undefined) return undefined;
  return sqlGet<{ readonly sender_name: string }>(
    store.db,
    `SELECT sender_name FROM items
     WHERE account_id = ? AND sender_subject_id LIKE ?
       AND sender_name NOT IN (sender_subject_id, ?)
     ORDER BY created_at DESC LIMIT 1`,
    accountId,
    `%${subjectId}`,
    UNNAMED_PERSON,
  )?.sender_name;
}

/** Lists the names of the people seen writing in a conversation, without those to leave out. */
export function listOtherSenderNames(
  store: StoreDb,
  containerId: string,
  isLeftOut: (senderSubjectId: string) => boolean,
): ReadonlyArray<string> {
  return sqlAll<{ readonly sender_name: string; readonly sender_subject_id: string }>(
    store.db,
    `SELECT sender_name, sender_subject_id FROM items
     WHERE container_id = ? AND (flags_mask & ${String(SELF_FLAG)}) = 0 AND sender_name != ?
     GROUP BY sender_subject_id ORDER BY MAX(created_at) DESC LIMIT 20`,
    containerId,
    UNNAMED_PERSON,
  )
    .filter((row) => !isLeftOut(row.sender_subject_id))
    .map((row) => row.sender_name)
    .sort((a, b) => a.localeCompare(b));
}

/** Counts messages from other people since a moment, leaving out thread replies. */
export function countChatMessagesSince(
  store: StoreDb,
  containerId: string,
  sinceMs: number,
): number {
  return (
    sqlGet<{ readonly total: number }>(
      store.db,
      `SELECT count(*) AS total FROM items
       WHERE container_id = ? AND parent_item_id IS NULL AND created_at > ?
         AND (flags_mask & ${String(SELF_FLAG)}) = 0`,
      containerId,
      sinceMs,
    )?.total ?? 0
  );
}
