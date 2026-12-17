// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { decodeAttachmentBytes, type ParsedEmlxAttachment, readEmlxFile } from "./emlxParser.ts";
import { readMailFolderEnvelopeById } from "./mailFolderEnvelope.ts";

/** Decoded mail attachment payload returned over loopback `/api/attachments`. */
export interface DecodedMailAttachment {
  readonly filename: string;
  readonly mimeType: string;
  readonly bytes: Buffer;
}

const PART_ID_RE = /^\d+(?:\.\d+)*$/;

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

function isPathInsideRoot(rootReal: string, candidateReal: string): boolean {
  return candidateReal === rootReal || candidateReal.startsWith(`${rootReal}${NodePath.sep}`);
}

function readAppleMailSidecar(
  emlxPath: string,
  rowId: number,
  partId: string,
  preferredName: string,
): Buffer | undefined {
  if (!PART_ID_RE.test(partId)) return undefined;
  const attachmentsRoot = NodePath.resolve(NodePath.dirname(emlxPath), "..", "Attachments");
  if (!NodeFS.existsSync(attachmentsRoot)) return undefined;
  try {
    const rootReal = NodeFS.realpathSync(attachmentsRoot);
    const partDir = NodePath.resolve(rootReal, String(rowId), partId);
    if (!NodeFS.existsSync(partDir)) return undefined;
    const partDirReal = NodeFS.realpathSync(partDir);
    if (!isPathInsideRoot(rootReal, partDirReal)) return undefined;
    const entries = NodeFS.readdirSync(partDirReal).filter((name) => !name.startsWith("."));
    const targetName = entries.includes(preferredName) ? preferredName : entries[0];
    if (targetName === undefined) return undefined;
    const filePath = NodePath.resolve(partDirReal, targetName);
    const fileReal = NodeFS.realpathSync(filePath);
    if (!isPathInsideRoot(partDirReal, fileReal)) return undefined;
    if (!NodeFS.statSync(fileReal).isFile()) return undefined;
    return NodeFS.readFileSync(fileReal);
  } catch {
    return undefined;
  }
}

function resolveMailSource(
  store: StoreDb,
  itemId: string,
): { readonly emlxPath: string; readonly rowId: number } | undefined {
  const folderMatch = /^folder-row-(\d+)$/.exec(itemId);
  if (folderMatch?.[1] !== undefined) {
    const rowId = Number(folderMatch[1]);
    const env = readMailFolderEnvelopeById(rowId);
    if (env?.emlxPath === undefined) return undefined;
    const acc = sqlGet<{ readonly enabled: number }>(
      store.db,
      `SELECT enabled FROM accounts WHERE id = ?`,
      env.accountId,
    );
    if (acc === undefined || acc.enabled !== 1) return undefined;
    return { emlxPath: env.emlxPath, rowId };
  }
  const row = sqlGet<{
    readonly external_id: string;
    readonly account_id: string;
    readonly body_ref: string | null;
  }>(
    store.db,
    `SELECT i.external_id, i.account_id, i.body_ref
     FROM items i
     JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
     WHERE i.id = ? AND i.source = 'mail'`,
    itemId,
  );
  if (row === undefined) return undefined;
  const rowId = /^\d+$/.test(row.external_id) ? Number(row.external_id) : undefined;
  if (row.body_ref !== null && NodeFS.existsSync(row.body_ref)) {
    return { emlxPath: row.body_ref, rowId: rowId ?? 0 };
  }
  if (rowId === undefined) return undefined;
  const env = readMailFolderEnvelopeById(rowId);
  return env?.emlxPath !== undefined ? { emlxPath: env.emlxPath, rowId } : undefined;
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

/** Reads and decodes one mail attachment from `.emlx` or Apple Mail's sidecar folder. */
export function readMailAttachmentBytes(
  store: StoreDb,
  itemId: string,
  partId: string,
): DecodedMailAttachment | undefined {
  try {
    const source = resolveMailSource(store, itemId);
    if (source === undefined) return undefined;
    const parsed = readEmlxFile(source.emlxPath);
    if (parsed === undefined) return undefined;
    const match = findMatchingAttachment(parsed.attachments, source.rowId, partId);
    if (match === undefined) return undefined;
    const filename = sanitizeAttachmentFilename(match.filename);
    let bytes: Buffer | undefined;
    if (match.isDownloaded && match.rawSlice.length > 0) {
      bytes = decodeAttachmentBytes(match);
    } else if (source.rowId > 0) {
      bytes = readAppleMailSidecar(source.emlxPath, source.rowId, match.partId, filename);
    }
    if (bytes === undefined) return undefined;
    return { filename, mimeType: match.mimeType || "application/octet-stream", bytes };
  } catch {
    return undefined;
  }
}
