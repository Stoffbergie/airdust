// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { AttachmentView, SharedFilesView, SharedFileView } from "@airdust/contracts";

import { formatBytesLabel, parseJsonSafe, sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import { readVoiceState } from "../../../voice/store/voiceState.ts";
import type { ChatFilePlace } from "../../messages/chatMessage.ts";
import type { ChatTimeStretch } from "../../sync/chatDriver.ts";
import { CHAT_SOURCES_SQL } from "../chatSourcesSql.ts";
import { DELETED_FLAG, IS_THREAD_REPLY_SQL, SELF_FLAG } from "../list/shownInChannel.ts";
import { readAuthorId } from "./chatAuthorId.ts";
import { formatChatSent } from "./chatSent.ts";
import type { ChatClock } from "./chatTimeLabels.ts";

interface ChatFileRow {
  readonly id: string;
  readonly item_id: string;
  readonly source: string;
  readonly filename: string;
  readonly mime_type: string;
  readonly size_bytes: number;
  readonly storage_ref: string | null;
  readonly file_hosts: string | null;
}

const COLUMNS = `a.id, a.item_id, a.source, a.filename, a.mime_type, a.size_bytes, a.storage_ref,
  (SELECT json_extract(meta_json, '$.fileHosts') FROM accounts WHERE id = a.account_id)
    AS file_hosts`;
const RECENT_FILES_LIMIT = 8;
const MOST_FILES = 200;
/**
 * A picture there is a small one of, which SharePoint makes of any picture it hands out. Whether
 * there is one of a picture without a place is only known once that was looked up.
 */
const IS_PHOTO_SQL = `(a.mime_type LIKE 'image/%'
    AND (a.storage_ref IS NULL OR json_extract(a.storage_ref, '$.previewUrl') IS NOT NULL
      OR (json_extract(a.storage_ref, '$.url') IS NULL AND EXISTS (
        SELECT 1 FROM accounts acc, json_each(acc.meta_json, '$.fileHosts') host
        WHERE acc.id = a.account_id
          AND json_extract(a.storage_ref, '$.webUrl') LIKE 'https://' || host.value || '/%'))))`;
/** Which files a list is about. A pasted picture has no name to list it by. */
const KIND_SQL = {
  photos: IS_PHOTO_SQL,
  files: `(a.mime_type != 'image/*' OR json_extract(a.storage_ref, '$.webUrl') IS NOT NULL)
    AND NOT ${IS_PHOTO_SQL}`,
};

/** Whether a file elsewhere can be read, because its account is signed in there. */
function isOnReadableHost(webUrl: string | undefined, fileHosts: string | null): boolean {
  const host = webUrl === undefined ? undefined : URL.parse(webUrl)?.host;
  const readable = parseJsonSafe<ReadonlyArray<string>>(fileHosts, []);
  return host !== undefined && readable.includes(host);
}

/** Whether a file belongs to a message that is not out yet. */
function isOnItsWay({ item_id: itemId }: ChatFileRow): boolean {
  return itemId.startsWith("msg-local-");
}

/** Says how large a file is, or why it cannot be opened yet. */
function describeSize(row: ChatFileRow, place: ChatFilePlace): string {
  const { source, size_bytes: bytes } = row;
  const isInWhatsApp = source === "whatsapp" && !isOnItsWay(row);
  if (isInWhatsApp && place.url === undefined) return "Not downloaded in WhatsApp";
  return bytes > 0 ? formatBytesLabel(bytes) : "";
}

function toPreviewVersion({ previewUrl }: ChatFilePlace): string | undefined {
  if (previewUrl === undefined) return undefined;
  return NodeCrypto.createHash("sha256").update(previewUrl).digest("hex").slice(0, 8);
}

function toAttachment(db: DatabaseSync, row: ChatFileRow): AttachmentView {
  const place = parseJsonSafe<ChatFilePlace>(row.storage_ref, {});
  const { width, height, durationMs, waveform, webUrl } = place;
  const isShared = place.url === undefined && isOnReadableHost(webUrl, row.file_hosts);
  const isSharedPicture = isShared && row.mime_type.startsWith("image/");
  return {
    id: row.id,
    name: row.filename,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sizeLabel: describeSize(row, place),
    isInline: false,
    isDownloaded: place.url !== undefined || isShared,
    isPlaceMissing: row.storage_ref === null && !isOnItsWay(row) ? true : undefined,
    hasPreview: place.previewUrl !== undefined || isSharedPicture ? true : undefined,
    previewVersion: toPreviewVersion(place),
    width,
    height,
    durationMs,
    waveform,
    webUrl,
    ...(row.mime_type.startsWith("audio/") ? readVoiceState(db, row.id) : {}),
  };
}

/** Lists the files of one message in the order they were sent. */
export function queryMessageFiles(db: DatabaseSync, itemId: string): ReadonlyArray<AttachmentView> {
  return sqlAll<ChatFileRow>(
    db,
    `SELECT ${COLUMNS} FROM attachments a WHERE a.item_id = ? ORDER BY a.rowid`,
    itemId,
  ).map((row) => toAttachment(db, row));
}

/** Lists the latest photos of a conversation, or its latest other files. */
export function queryRecentFiles(
  db: DatabaseSync,
  {
    channelId,
    kind,
    limit = RECENT_FILES_LIMIT,
  }: {
    readonly channelId: string;
    readonly kind: keyof typeof KIND_SQL;
    readonly limit?: number;
  },
  clock: ChatClock,
): ReadonlyArray<SharedFileView> {
  return sqlAll<
    ChatFileRow & {
      readonly parent_item_id: string | null;
      readonly account_id: string;
      readonly sender_subject_id: string;
      readonly flags_mask: number;
      readonly sender_name: string;
      readonly is_self: number;
      readonly created_at: number;
    }
  >(
    db,
    `SELECT ${COLUMNS}, i.parent_item_id, i.sender_name, i.created_at, i.account_id,
       i.sender_subject_id, i.flags_mask,
       (i.flags_mask & ${String(SELF_FLAG)}) != 0 AS is_self
     FROM attachments a JOIN items i ON i.id = a.item_id
     JOIN containers c ON c.id = a.container_id AND c.is_included = 1
     JOIN accounts owner ON owner.id = c.account_id AND owner.enabled = 1
     WHERE a.container_id = ? AND ${KIND_SQL[kind]}
       AND (i.flags_mask & ${String(DELETED_FLAG)}) = 0
     ORDER BY a.created_at DESC LIMIT ?`,
    channelId,
    limit,
  ).map((row) => ({
    ...toAttachment(db, row),
    messageId: row.item_id,
    parentId: row.parent_item_id ?? undefined,
    sent: formatChatSent(
      { name: row.sender_name, isSelf: row.is_self === 1, atMs: row.created_at },
      clock,
    ),
    authorId: readAuthorId(row),
  }));
}

/** Lists the photos and the other files of a conversation, for who looks through all of them. */
export function querySharedFiles(
  db: DatabaseSync,
  channelId: string,
  clock: ChatClock,
): SharedFilesView {
  return {
    photos: queryRecentFiles(db, { channelId, kind: "photos", limit: MOST_FILES }, clock),
    files: queryRecentFiles(db, { channelId, kind: "files", limit: MOST_FILES }, clock),
  };
}

/** A stored file with the conversation it was shared in and where its provider keeps it. */
export interface StoredChatFile {
  readonly name: string;
  readonly mimeType: string;
  readonly accountId: string;
  readonly containerId: string;
  readonly place: ChatFilePlace;
}

/** Whether this is a message of Teams or Slack rather than a mail. */
export function isChatItem(db: DatabaseSync, itemId: string): boolean {
  const row = sqlGet(
    db,
    `SELECT 1 FROM items WHERE id = ? AND source IN (${CHAT_SOURCES_SQL})`,
    itemId,
  );
  return row !== undefined;
}

/** Finds a file of one message, unless its account is off or its conversation is hidden. */
export function findStoredChatFile(
  db: DatabaseSync,
  itemId: string,
  fileId: string,
): StoredChatFile | undefined {
  const row = sqlGet<ChatFileRow & { readonly account_id: string; readonly container_id: string }>(
    db,
    `SELECT ${COLUMNS}, a.account_id, a.container_id FROM attachments a
     JOIN accounts acc ON acc.id = a.account_id AND acc.enabled = 1
     JOIN containers c ON c.id = a.container_id AND c.is_included = 1
     WHERE a.id = ? AND a.item_id = ? AND a.source IN (${CHAT_SOURCES_SQL})`,
    fileId,
    itemId,
  );
  if (row === undefined) return undefined;
  return {
    name: row.filename,
    mimeType: row.mime_type,
    accountId: row.account_id,
    containerId: row.container_id,
    place: parseJsonSafe<ChatFilePlace>(row.storage_ref, {}),
  };
}

/**
 * Finds a file without a place in a message: when it was sent, and the message its thread hangs
 * under when it is only shown there.
 */
export function findUnplacedFile(
  db: DatabaseSync,
  containerId: string,
  itemId: string,
): { readonly sentMs: number; readonly threadId: string | undefined } | undefined {
  const row = sqlGet<{ readonly created_at: number; readonly thread_id: string | null }>(
    db,
    `SELECT a.created_at, CASE WHEN ${IS_THREAD_REPLY_SQL} THEN i.parent_item_id END AS thread_id
     FROM attachments a JOIN items i ON i.id = a.item_id
     WHERE a.item_id = ? AND a.container_id = ? AND a.source IN (${CHAT_SOURCES_SQL})
       AND a.storage_ref IS NULL`,
    itemId,
    containerId,
  );
  return row && { sentMs: row.created_at, threadId: row.thread_id ?? undefined };
}

/**
 * Remembers that the provider no longer has the files left without a place in this time. Leaves out
 * those of thread replies unless they were downloaded too.
 */
export function noteFilesLookedFor(
  db: DatabaseSync,
  containerId: string,
  time: ChatTimeStretch & { readonly hasReplies: boolean },
): void {
  db.prepare(
    `UPDATE attachments SET storage_ref = '{}'
     WHERE container_id = ? AND storage_ref IS NULL AND item_id NOT LIKE 'msg-local-%'
       AND created_at >= ? AND created_at < ?
       AND (? OR EXISTS (SELECT 1 FROM items i WHERE i.id = item_id AND NOT ${IS_THREAD_REPLY_SQL}))`,
  ).run(containerId, time.fromMs, time.beforeMs, time.hasReplies ? 1 : 0);
}

/** Remembers the same of the replies in one thread. */
export function noteThreadFilesLookedFor(
  db: DatabaseSync,
  threadId: string,
  time: ChatTimeStretch,
): void {
  db.prepare(
    `UPDATE attachments SET storage_ref = '{}'
     WHERE storage_ref IS NULL AND item_id NOT LIKE 'msg-local-%'
       AND created_at >= ? AND created_at < ?
       AND item_id IN (SELECT id FROM items WHERE parent_item_id = ?)`,
  ).run(time.fromMs, time.beforeMs, threadId);
}
