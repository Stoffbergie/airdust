// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { parseJsonSafe, sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { IS_DISCARDED_SQL } from "./store/outboxMarks.ts";

/** The most one mail can carry; larger mail is refused by most providers once encoded. */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

const KEEP_UNUSED_MS = 60 * 24 * 60 * 60 * 1000;
const RECENT_FILES = 4;
const RECENT_MESSAGES = 50;
const OUTGOING_SCHEME = "outgoing-file:";
export const FILE_ID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MIME_TYPE_RE = /^[\w.+-]+\/[\w.+-]+$/;

/** A file saved for sending, as stored with an unfinished or queued mail. */
export interface OutgoingFile {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sha256?: string | undefined;
  /** How the text starts, when the file holds a forwarded message. */
  readonly preview?: string | undefined;
}

/** A file saved for sending with its contents. */
export interface FileToSend extends OutgoingFile {
  readonly bytes: Uint8Array;
}

function outgoingDir(dataDir: string): string {
  return NodePath.join(dataDir, "outgoing-files");
}

/** The address of a file that is on its way out, which is only read from here. */
export function toOutgoingUrl(id: string): string {
  return `${OUTGOING_SCHEME}${id}`;
}

/** Finds which file on its way out an address is about. */
export function readOutgoingId(url: string | undefined): string | undefined {
  const id = url?.startsWith(OUTGOING_SCHEME) === true ? url.slice(OUTGOING_SCHEME.length) : "";
  return FILE_ID_RE.test(id) ? id : undefined;
}

/** Reads a file that is on its way out, or nothing when it is no longer kept. */
export function readOutgoingFile(dataDir: string, id: string): Buffer | undefined {
  const path = NodePath.join(outgoingDir(dataDir), id);
  return NodeFS.existsSync(path) ? NodeFS.readFileSync(path) : undefined;
}

/** Whether a file that was saved for sending is still here. */
export function isStillKept(dataDir: string, id: string): boolean {
  return NodeFS.existsSync(NodePath.join(outgoingDir(dataDir), id));
}

/** Tells files apart by their name and contents, whatever their ids are. */
export function describeContents(files: ReadonlyArray<OutgoingFile>): string {
  return files.map(({ name, sha256 }) => `${name}\0${sha256 ?? ""}`).join("\n");
}

function recentFileKey(path: string, file: OutgoingFile): string {
  const digest =
    typeof file.sha256 === "string" && file.sha256.length > 0
      ? file.sha256
      : NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(path)).digest("hex");
  return `${file.name}\0${digest}`;
}

/** Lists the last files sent from one account that are still here, newest first. */
export function listRecentFiles(
  store: StoreDb,
  dataDir: string,
  accountId: string,
): ReadonlyArray<OutgoingFile> {
  const messages = sqlAll<{ readonly payload_json: string; readonly updated_at: number }>(
    store.db,
    `SELECT payload_json, updated_at FROM outbox
     WHERE account_id = ? AND state = 'confirmed'
       AND json_array_length(payload_json, '$.attachments') > 0
     ORDER BY updated_at DESC, rowid DESC LIMIT ${String(RECENT_MESSAGES)}`,
    accountId,
  );
  const cutoff = Date.now() - KEEP_UNUSED_MS;
  const files = new Map<string, OutgoingFile>();
  for (const { payload_json, updated_at } of messages) {
    const { attachments } = parseJsonSafe<{ readonly attachments?: unknown }>(payload_json, {});
    for (const file of parseOutgoingFiles(attachments)) {
      if (files.size === RECENT_FILES) return [...files.values()];
      const path = NodePath.join(outgoingDir(dataDir), file.id);
      if (!NodeFS.existsSync(path)) continue;
      if (Math.max(NodeFS.statSync(path).mtimeMs, updated_at) < cutoff) continue;
      const key = recentFileKey(path, file);
      if (!files.has(key)) files.set(key, file);
    }
  }
  return [...files.values()];
}

/** Copies a file that was sent from the same account before, to send it once more. */
export function copyRecentFile(
  store: StoreDb,
  dataDir: string,
  source: { readonly accountId: string; readonly fileId: string },
): OutgoingFile {
  const recent = listRecentFiles(store, dataDir, source.accountId);
  const file = recent.find(({ id }) => id === source.fileId);
  if (file === undefined)
    throw new KnownFailure("This file is no longer available. Attach it again");
  const id = NodeCrypto.randomUUID();
  const directory = outgoingDir(dataDir);
  NodeFS.copyFileSync(NodePath.join(directory, file.id), NodePath.join(directory, id));
  return { ...file, id };
}

function listFilesToOffer(store: StoreDb, dataDir: string): ReadonlySet<string> {
  const accounts = sqlAll<{ readonly account_id: string }>(
    store.db,
    `SELECT DISTINCT account_id FROM outbox`,
  );
  return new Set(
    accounts.flatMap(({ account_id }) =>
      listRecentFiles(store, dataDir, account_id).map(({ id }) => id),
    ),
  );
}

/**
 * Deletes the files of sent mail, and those no unsent or restorable mail has used for 60 days. The
 * last few that were sent from an account stay for those 60 days, to be attached again.
 */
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
  const toOffer = listFilesToOffer(store, dataDir);
  for (const id of NodeFS.readdirSync(directory).filter((name) => FILE_ID_RE.test(name))) {
    const path = NodePath.join(directory, id);
    const { mtimeMs } = NodeFS.statSync(path);
    if (toOffer.has(id)) continue;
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
    const lastUsedAt = Math.max(mail?.used_at ?? 0, mtimeMs);
    const isSentAndDone = mail?.sent === 1 && !toOffer.has(id);
    const isUnused = isSentAndDone || lastUsedAt < cutoff;
    if (mail?.waiting !== 1 && isUnused && !isOnWaitingDraft(store, id)) NodeFS.rmSync(path);
  }
}

/** Whether a draft of a connection that waits for the person holds a file. */
function isOnWaitingDraft(store: StoreDb, id: string): boolean {
  const draft = sqlGet(
    store.db,
    `SELECT 1 FROM drafts d JOIN inbox_items i ON i.id = d.inbox_id
     WHERE d.state = 'pending_review' AND i.state <> 'deleted'
       AND instr(d.attachments_json, ?) > 0`,
    id,
  );
  return draft !== undefined;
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
    sha256: NodeCrypto.createHash("sha256").update(file.bytes).digest("hex"),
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

/** Whether some of the files stored with a draft were never saved for sending. */
export function hasUnsavedFiles(filesJson: string): boolean {
  const files = parseJsonSafe<Array<unknown>>(filesJson, []);
  return parseOutgoingFiles(files).length < files.length;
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
      throw new KnownFailure(`${file.name} is no longer available. Attach it again`);
    }
    totalBytes += NodeFS.statSync(path).size;
  }
  if (totalBytes > MAX_ATTACHMENT_BYTES) {
    throw new KnownFailure("Attachments can be 20 MB together at most");
  }
}

/** Reads the files of a message being queued, refusing it when any of them could not be sent. */
export function requireOutgoingFiles(dataDir: string, raw: unknown): Array<OutgoingFile> {
  const files = parseOutgoingFiles(raw);
  if (Array.isArray(raw) && files.length !== raw.length) {
    throw new KnownFailure("An attachment is no longer available. Attach it again");
  }
  assertFilesCanBeSent(dataDir, files);
  return files;
}

/** Loads the contents of the files of a message for sending. */
export function readOutgoingFiles(
  dataDir: string,
  files: ReadonlyArray<OutgoingFile>,
): Array<FileToSend> {
  assertFilesCanBeSent(dataDir, files);
  return files.map((file) => ({
    ...file,
    bytes: NodeFS.readFileSync(NodePath.join(outgoingDir(dataDir), file.id)),
  }));
}
