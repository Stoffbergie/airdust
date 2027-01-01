// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import { rowIdOfShownMessage } from "@airdust/shared/mailMessageId";

import { shownMessageId } from "../../store/mailIdentity.ts";
import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import {
  decodeAttachmentBytes,
  type ParsedEmlxAttachment,
  type ParsedEmlxMessage,
} from "./emlxParser.ts";
import { readShownFolderMessage } from "./mailFolderEnvelope.ts";
import { locateStoredMailFile, readMessageFile, type StoredMailFile } from "./storedMailFiles.ts";

/** Decoded mail attachment payload returned over loopback `/api/attachments`. */
export interface DecodedMailAttachment {
  readonly filename: string;
  /** The whole name it was sent with. `filename` is safe to save with, and may be shorter. */
  readonly sentName: string;
  readonly mimeType: string;
  readonly bytes: Buffer;
}

function truncateUtf8Bytes(input: string, maxBytes: number): string {
  let out = "";
  let used = 0;
  for (const ch of input) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (used + chBytes > maxBytes) break;
    out += ch;
    used += chBytes;
  }
  return out;
}

function sanitizeAttachmentFilename(raw: string): string {
  const base = NodePath.basename(raw.replace(/\\/g, "/"))
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/^\.+/, "")
    .trim();
  const safe = truncateUtf8Bytes(base, 180).trim();
  if (safe.length === 0 || safe === "." || safe === "..") {
    return "attachment";
  }
  return safe;
}

interface MessageSource {
  readonly emlxPath: string;
  readonly rowId: number;
  readonly messageId: string;
}

function resolveMailSource(store: StoreDb, shownId: string): MessageSource | undefined {
  if (shownId.startsWith("folder-row-")) {
    const env = readShownFolderMessage(shownId);
    if (env?.emlxPath === undefined) return undefined;
    const acc = sqlGet<{ readonly enabled: number }>(
      store.db,
      `SELECT enabled FROM accounts WHERE id = ?`,
      env.accountId,
    );
    if (acc === undefined || acc.enabled !== 1) return undefined;
    return { emlxPath: env.emlxPath, rowId: env.rowId, messageId: env.rfcMessageId };
  }
  const row = sqlGet<StoredMailFile & { readonly id: string }>(
    store.db,
    `SELECT i.id, i.external_id, i.account_id, i.global_key, i.sender_email, i.created_at, i.body_ref
     FROM items i
     JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
     WHERE i.id = ? AND i.source = 'mail'`,
    rowIdOfShownMessage(shownId),
  );
  if (row === undefined || shownMessageId(row) !== shownId) return undefined;
  const emlxPath = locateStoredMailFile(row);
  if (emlxPath === undefined) return undefined;
  return { emlxPath, rowId: Number(row.external_id), messageId: row.global_key };
}

function findMatchingAttachment(
  attachments: ReadonlyArray<ParsedEmlxAttachment>,
  rowId: number,
  requestedPartId: string,
): ParsedEmlxAttachment | undefined {
  const normalized = requestedPartId.replace(/^att-\d+-/, "");
  return attachments.find(
    (att) =>
      att.partId === requestedPartId ||
      att.partId === normalized ||
      `att-${String(rowId)}-${att.partId}` === requestedPartId,
  );
}

/** Reads the message the app knows as `shownId`, or nothing when its file cannot be read. */
export function readShownMessage(store: StoreDb, shownId: string): ParsedEmlxMessage | undefined {
  try {
    const source = resolveMailSource(store, shownId);
    return source && readMessageFile(source.emlxPath, source.messageId);
  } catch {
    return undefined;
  }
}

/** Reads and decodes one attachment of the message the app knows as `shownId`. */
export function readMailAttachmentBytes(
  store: StoreDb,
  shownId: string,
  partId: string,
): DecodedMailAttachment | undefined {
  try {
    const source = resolveMailSource(store, shownId);
    if (source === undefined) return undefined;
    const parsed = readMessageFile(source.emlxPath, source.messageId);
    if (parsed === undefined) return undefined;
    const match = findMatchingAttachment(parsed.attachments, source.rowId, partId);
    if (match === undefined || !match.isDownloaded) return undefined;
    const filename = sanitizeAttachmentFilename(match.filename);
    const bytes = decodeAttachmentBytes(match);
    const mimeType = match.mimeType || "application/octet-stream";
    return { filename, sentName: match.filename, mimeType, bytes };
  } catch {
    return undefined;
  }
}
