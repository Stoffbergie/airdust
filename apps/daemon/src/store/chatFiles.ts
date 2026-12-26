import type { DatabaseSync } from "node:sqlite";

import type { AttachmentView } from "@airdust/contracts";

import type { ChatFilePlace } from "../adapters/chatMessage.ts";
import { formatBytesLabel, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

interface ChatFileRow {
  readonly id: string;
  readonly item_id: string;
  readonly filename: string;
  readonly mime_type: string;
  readonly size_bytes: number;
  readonly storage_ref: string | null;
}

const COLUMNS = `a.id, a.item_id, a.filename, a.mime_type, a.size_bytes, a.storage_ref`;
const RECENT_FILES_LIMIT = 8;

function toAttachment(row: ChatFileRow): AttachmentView {
  const place = parseJsonSafe<ChatFilePlace>(row.storage_ref, {});
  const { width, height, durationMs, waveform, webUrl } = place;
  return {
    id: row.id,
    name: row.filename,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sizeLabel: row.size_bytes > 0 ? formatBytesLabel(row.size_bytes) : "",
    isInline: false,
    isDownloaded: place.url !== undefined,
    hasPreview: place.previewUrl === undefined ? undefined : true,
    width,
    height,
    durationMs,
    waveform,
    webUrl,
  };
}

/** Lists the files of one message in the order they were sent. */
export function queryMessageFiles(db: DatabaseSync, itemId: string): ReadonlyArray<AttachmentView> {
  return sqlAll<ChatFileRow>(
    db,
    `SELECT ${COLUMNS} FROM attachments a WHERE a.item_id = ? ORDER BY a.rowid`,
    itemId,
  ).map(toAttachment);
}

/** Lists the latest files of a conversation. */
export function queryRecentFiles(db: DatabaseSync, channelId: string) {
  return sqlAll<ChatFileRow & { readonly parent_item_id: string | null }>(
    db,
    `SELECT ${COLUMNS}, i.parent_item_id FROM attachments a JOIN items i ON i.id = a.item_id
     WHERE a.container_id = ?
     ORDER BY a.created_at DESC LIMIT ${String(RECENT_FILES_LIMIT)}`,
    channelId,
  ).map((row) => ({
    ...toAttachment(row),
    messageId: row.item_id,
    parentId: row.parent_item_id ?? undefined,
  }));
}

/** A stored file with the conversation it was shared in and where its provider keeps it. */
export interface StoredChatFile {
  readonly name: string;
  readonly mimeType: string;
  readonly containerId: string;
  readonly place: ChatFilePlace;
}

/** Whether this is a message of Teams or Slack rather than a mail. */
export function isChatItem(db: DatabaseSync, itemId: string): boolean {
  const row = sqlGet(
    db,
    `SELECT 1 FROM items WHERE id = ? AND source IN ('teams', 'slack')`,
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
  const row = sqlGet<ChatFileRow & { readonly container_id: string }>(
    db,
    `SELECT ${COLUMNS}, a.container_id FROM attachments a
     JOIN accounts acc ON acc.id = a.account_id AND acc.enabled = 1
     JOIN containers c ON c.id = a.container_id AND c.is_included = 1
     WHERE a.id = ? AND a.item_id = ? AND a.source IN ('teams', 'slack')`,
    fileId,
    itemId,
  );
  if (row === undefined) return undefined;
  return {
    name: row.filename,
    mimeType: row.mime_type,
    containerId: row.container_id,
    place: parseJsonSafe<ChatFilePlace>(row.storage_ref, {}),
  };
}
