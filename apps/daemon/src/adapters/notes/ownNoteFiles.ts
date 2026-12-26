// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { purgeDeletedNotes } from "../../store/OwnNotes.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { ifReachable } from "./noteFiles.ts";

const FILE_ID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PREVIEW_ENDING = ".preview";
const KEEP_UNUSED_MS = 30 * 86_400_000;

function filesFolder(dataDir: string): string {
  return NodePath.join(dataDir, "note-files");
}

function writeWhole(path: string, bytes: Uint8Array): void {
  try {
    NodeFS.writeFileSync(path, bytes, { mode: 0o600 });
  } catch (error) {
    NodeFS.rmSync(path, { force: true });
    throw error;
  }
}

/**
 * Keeps a file of a note made in Airdust and returns its id. A `preview` is the version to show of
 * a picture that a window cannot show itself.
 */
export function saveOwnNoteFile(dataDir: string, bytes: Uint8Array, preview?: Uint8Array): string {
  const folder = filesFolder(dataDir);
  NodeFS.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const id = NodeCrypto.randomUUID();
  const path = NodePath.join(folder, id);
  writeWhole(path, bytes);
  if (preview !== undefined) writeWhole(path + PREVIEW_ENDING, preview);
  return id;
}

/** Reads the version to show of a file, or the file itself. There may be none with this id. */
export function readOwnNoteFile(
  dataDir: string,
  fileId: string,
  version: "shown" | "original",
): Buffer | undefined {
  if (!FILE_ID_PATTERN.test(fileId)) return undefined;
  const path = NodePath.join(filesFolder(dataDir), fileId);
  const candidates = version === "shown" ? [path + PREVIEW_ENDING, path] : [path];
  const found = candidates.find((candidate) => NodeFS.existsSync(candidate));
  return found === undefined ? undefined : NodeFS.readFileSync(found);
}

/** Notes that files are used until now, for a note that no longer has them. */
export function markNoteFilesUsed(dataDir: string, fileIds: ReadonlyArray<string>): void {
  const now = new Date();
  for (const id of fileIds.filter((fileId) => FILE_ID_PATTERN.test(fileId))) {
    const path = NodePath.join(filesFolder(dataDir), id);
    ifReachable(() => NodeFS.utimesSync(path, now, now));
  }
}

/**
 * Deletes files that no note has used for 30 days, so undo and a second window can still use them.
 * A file counts as used now when a note has it now.
 */
function removeUnusedNoteFiles(dataDir: string, usedIds: ReadonlySet<string>): void {
  const folder = filesFolder(dataDir);
  if (!NodeFS.existsSync(folder)) return;
  markNoteFilesUsed(dataDir, [...usedIds]);
  const oldest = Date.now() - KEEP_UNUSED_MS;
  for (const id of NodeFS.readdirSync(folder).filter((name) => FILE_ID_PATTERN.test(name))) {
    const path = NodePath.join(folder, id);
    if (usedIds.has(id) || NodeFS.statSync(path).mtimeMs >= oldest) continue;
    NodeFS.rmSync(path);
    NodeFS.rmSync(path + PREVIEW_ENDING, { force: true });
  }
}

/**
 * Removes notes that were deleted over 30 days ago, and the files that only they had. What cannot
 * be removed now stays until the next time, because the rest of Airdust does not depend on it.
 */
export function removeDeletedNotes(store: StoreDb, dataDir: string): void {
  try {
    removeUnusedNoteFiles(dataDir, purgeDeletedNotes(store, Date.now()));
  } catch (cause) {
    process.stderr.write(`[airdustd] could not remove deleted notes: ${String(cause)}\n`);
  }
}
