// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { IS_DISCARDED_SQL } from "../store/outboxMarks.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

/** The most one mail can carry; larger mail is refused by most providers once encoded. */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

const KEEP_UNUSED_MS = 60 * 24 * 60 * 60 * 1000;
const FILE_ID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MIME_TYPE_RE = /^[\w.+-]+\/[\w.+-]+$/;

/** A file saved for sending, as stored with an unfinished or queued mail. */
export interface OutgoingFile {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  /** How the text starts, when the file holds a forwarded message. */
  readonly preview?: string | undefined;
}

function outgoingDir(dataDir: string): string {
  return NodePath.join(dataDir, "outgoing-files");
}

/** Deletes the files of sent mail, and those no unsent or restorable mail has used for 60 days. */
export function removeUnusedFiles(store: StoreDb, dataDir: string): void {
  const cutoff = Date.now() - KEEP_UNUSED_MS;
  store.db
    .prepare(
      `UPDATE outbox SET payload_json = json_remove(payload_json, '$.heldAs')
       WHERE ${IS_DISCARDED_SQL} AND updated_at < ?`,
    )
    .run(cutoff);
  const directory = outgoingDir(dataDir);
  if (!NodeFS.existsSync(directory)) return;
  for (const id of NodeFS.readdirSync(directory).filter((name) => FILE_ID_RE.test(name))) {
    const path = NodePath.join(directory, id);
    const mail = sqlGet<{
      readonly waiting: number | null;
      readonly sent: number | null;
      readonly used_at: number | null;
    }>(
      store.db,
      `SELECT MAX(state NOT IN ('confirmed', 'cancelled') OR ${IS_DISCARDED_SQL}) AS waiting,
         MAX(state = 'confirmed') AS sent, MAX(updated_at) AS used_at
       FROM outbox WHERE instr(payload_json, ?) > 0`,
      id,
    );
    const lastUsedAt = Math.max(mail?.used_at ?? 0, NodeFS.statSync(path).mtimeMs);
    const isUnused = mail?.sent === 1 || lastUsedAt < cutoff;
    if (mail?.waiting !== 1 && isUnused) NodeFS.rmSync(path);
  }
}

/** Counts files of unfinished mail as used, since only the app knows about those drafts. */
export function keepOutgoingFiles(dataDir: string, ids: ReadonlyArray<string>): void {
  const now = new Date();
  for (const id of ids.filter((entry) => FILE_ID_RE.test(entry))) {
    const path = NodePath.join(outgoingDir(dataDir), id);
    if (NodeFS.existsSync(path)) NodeFS.utimesSync(path, now, now);
  }
}

/** Copies a picked file into the data folder, so it can still be sent after a restart. */
export function saveOutgoingFile(
  dataDir: string,
  file: { readonly name: string; readonly mimeType: string; readonly bytes: Uint8Array },
): OutgoingFile {
  const directory = outgoingDir(dataDir);
  NodeFS.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const id = NodeCrypto.randomUUID();
  const path = NodePath.join(directory, id);
  try {
    NodeFS.writeFileSync(path, file.bytes, { mode: 0o600 });
  } catch (error) {
    NodeFS.rmSync(path, { force: true });
    throw error;
  }
  const name = file.name.replace(/[\u0000-\u001f\u007f/\\]/g, "_").trim();
  return {
    id,
    name: name.length > 0 ? name : "attachment",
    mimeType: MIME_TYPE_RE.test(file.mimeType) ? file.mimeType : "application/octet-stream",
    sizeBytes: file.bytes.length,
  };
}

/** Reads the file references stored with a mail, ignoring anything that is not one. */
export function parseOutgoingFiles(raw: unknown): Array<OutgoingFile> {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (file: Partial<OutgoingFile> | null): file is OutgoingFile =>
      typeof file?.id === "string" &&
      FILE_ID_RE.test(file.id) &&
      typeof file.name === "string" &&
      typeof file.mimeType === "string" &&
      typeof file.sizeBytes === "number",
  );
}

/** Names the files of a queued mail, to show what it is when it has no text. */
export function listFileNames(payload: { readonly attachments?: unknown }): string {
  return parseOutgoingFiles(payload.attachments)
    .map((file) => file.name)
    .join(", ");
}

function assertFilesCanBeSent(dataDir: string, files: ReadonlyArray<OutgoingFile>): void {
  let totalBytes = 0;
  for (const file of files) {
    const path = NodePath.join(outgoingDir(dataDir), file.id);
    if (!NodeFS.existsSync(path)) {
      throw new Error(`${file.name} is no longer available. Attach it again`);
    }
    totalBytes += NodeFS.statSync(path).size;
  }
  if (totalBytes > MAX_ATTACHMENT_BYTES) {
    throw new Error("Attachments can be 20 MB together at most");
  }
}

/** Reads the files of a mail being queued, refusing it when any of them could not be sent. */
export function requireOutgoingFiles(dataDir: string, raw: unknown): Array<OutgoingFile> {
  const files = parseOutgoingFiles(raw);
  if (Array.isArray(raw) && files.length !== raw.length) {
    throw new Error("An attachment is no longer available. Attach it again");
  }
  assertFilesCanBeSent(dataDir, files);
  return files;
}

/** Loads the contents of a mail's files for sending. */
export function readOutgoingFiles(
  dataDir: string,
  files: ReadonlyArray<OutgoingFile>,
): Array<OutgoingFile & { readonly bytes: Uint8Array }> {
  assertFilesCanBeSent(dataDir, files);
  return files.map((file) => ({
    ...file,
    bytes: NodeFS.readFileSync(NodePath.join(outgoingDir(dataDir), file.id)),
  }));
}
