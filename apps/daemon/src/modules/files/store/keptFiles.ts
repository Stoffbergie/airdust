// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { readKeptFlags } from "../../chat/store/messages/keepRange.ts";

/** Maximum size of a single file kept on this Mac. */
export const MAX_KEPT_FILE_BYTES = 50 * 1024 * 1024;
const MAX_FOLDER_BYTES = 200 * 1024 * 1024;
/** Leaves room in the folder for the largest file while it is being saved. */
const MAX_KEPT_BYTES = MAX_FOLDER_BYTES - MAX_KEPT_FILE_BYTES;
const KEPT_AFTER_CLEANING_BYTES = 0.9 * MAX_KEPT_BYTES;
const META_LENGTH_BYTES = 4;
const UNFINISHED = ".tmp";

/** Owns the pictures that belong to no account, such as the icon of a company. */
export const EVERYBODY = "everybody";

/** Where files are kept, and the store that says whether they may be. */
export interface KeptFilesSource {
  readonly store: StoreDb;
  readonly dataDir: string;
}

/** A kept file by the account it goes away with and a name that is another one when it changes. */
export interface KeptFilePlace {
  readonly source: KeptFilesSource;
  readonly owner: string;
  readonly name: string;
}

interface KeptFileMeta {
  readonly filename: string;
  readonly mimeType: string;
  readonly keptAtMs: number;
}

export interface OpenedKeptFile extends KeptFileMeta {
  readonly handle: NodeFS.promises.FileHandle;
  /** Where the file itself starts. */
  readonly startsAt: number;
  readonly sizeBytes: number;
}

let clearCount = 0;
const dropCounts = new Map<string, number>();
/** Only says when to clean, and may be too high. A cleaning goes by what is really there. */
let keptBytes = 0;
let firstLook: Promise<void> | undefined;
let cleaning: Promise<void> | undefined;

/** Whether files are kept at all, which the person decides in the settings. */
export function mayKeepFiles({ store }: KeptFilesSource): boolean {
  return readKeptFlags(store).keepFiles;
}

/** The folder of all kept files. They can all be read again, so none of them is in the store. */
export function keptFilesFolder(dataDir: string): string {
  return NodePath.join(dataDir, "chat-files");
}

function toHash(text: string): string {
  return NodeCrypto.createHash("sha256").update(text).digest("hex");
}

function toPath({ source, owner, name }: KeptFilePlace): string {
  return NodePath.join(keptFilesFolder(source.dataDir), toHash(owner), toHash(name));
}

/** Counts how often a file was cleared or dropped, so one that was on its way then is not kept. */
export function readKeptFileClearCount(place: KeptFilePlace): number {
  return clearCount + (dropCounts.get(toPath(place)) ?? 0);
}

async function readStart(handle: NodeFS.promises.FileHandle): Promise<OpenedKeptFile> {
  const length = Buffer.alloc(META_LENGTH_BYTES);
  await handle.read(length, 0, META_LENGTH_BYTES, 0);
  const meta = Buffer.alloc(length.readUInt32BE());
  await handle.read(meta, 0, meta.length, META_LENGTH_BYTES);
  const startsAt = META_LENGTH_BYTES + meta.length;
  const { size } = await handle.stat();
  const parsed = JSON.parse(meta.toString("utf8")) as KeptFileMeta;
  return { ...parsed, handle, startsAt, sizeBytes: size - startsAt };
}

/** Opens a kept file, which also makes it the last one to be dropped. The caller closes it. */
export async function openKeptFile(place: KeptFilePlace): Promise<OpenedKeptFile | undefined> {
  if (!mayKeepFiles(place.source)) return undefined;
  let handle: NodeFS.promises.FileHandle | undefined;
  try {
    handle = await NodeFS.promises.open(toPath(place), "r");
    const opened = await readStart(handle);
    const now = new Date();
    await handle.utimes(now, now);
    return opened;
  } catch {
    await handle?.close().catch(() => undefined);
    return undefined;
  }
}

/** Reads an opened kept file, or only its first `maxBytes`, and closes it. */
export async function readKeptFile(kept: OpenedKeptFile, maxBytes = Infinity): Promise<Buffer> {
  const { handle, startsAt, sizeBytes } = kept;
  try {
    const bytes = Buffer.alloc(Math.min(sizeBytes, maxBytes));
    await handle.read(bytes, 0, bytes.length, startsAt);
    return bytes;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function listKeptFiles(dataDir: string) {
  const folder = keptFilesFolder(dataDir);
  const entries = await NodeFS.promises.readdir(folder, { recursive: true, withFileTypes: true });
  const files: Array<{ path: string; bytes: number; usedAtMs: number }> = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const path = NodePath.join(entry.parentPath, entry.name);
    const stat = await NodeFS.promises.stat(path).catch(() => undefined);
    if (stat !== undefined) files.push({ path, bytes: stat.size, usedAtMs: stat.mtimeMs });
  }
  return files;
}

async function dropNow(dataDir: string): Promise<void> {
  try {
    for (;;) {
      keptBytes = 0;
      const files = await listKeptFiles(dataDir);
      let total = files.reduce((sum, file) => sum + file.bytes, 0);
      keptBytes += total;
      if (keptBytes <= MAX_KEPT_BYTES) return;
      if (total <= MAX_KEPT_BYTES) continue;
      for (const file of files.toSorted((a, b) => a.usedAtMs - b.usedAtMs)) {
        if (total <= KEPT_AFTER_CLEANING_BYTES) break;
        await NodeFS.promises.rm(file.path, { force: true });
        total -= file.bytes;
      }
    }
  } finally {
    cleaning = undefined;
  }
}

/** Files that finish together share one cleaning, which looks again until all of them fit. */
function dropLongestUnused(dataDir: string): Promise<void> {
  cleaning ??= dropNow(dataDir);
  return cleaning;
}

/** Deletes what is left of files that were being saved when Airdust stopped. */
async function removeUnfinished(dataDir: string): Promise<void> {
  for (const { path } of await listKeptFiles(dataDir)) {
    if (path.endsWith(UNFINISHED)) await NodeFS.promises.rm(path, { force: true });
  }
}

async function removeFolders(dataDir: string, staying: ReadonlySet<string>): Promise<void> {
  const folder = keptFilesFolder(dataDir);
  const names = await NodeFS.promises.readdir(folder).catch(() => []);
  for (const name of names) {
    if (staying.has(name)) continue;
    const path = NodePath.join(folder, name);
    await NodeFS.promises.rm(path, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Deletes the files of accounts that are no longer in Airdust, and what does not fit, once. */
export async function tidyKeptFilesOnce({ store, dataDir }: KeptFilesSource): Promise<void> {
  firstLook ??= (async () => {
    const accounts = sqlAll<{ readonly id: string }>(store.db, `SELECT id FROM accounts`);
    const owners = [EVERYBODY, ...accounts.map(({ id }) => id)];
    await removeFolders(dataDir, new Set(owners.map(toHash)));
    await removeUnfinished(dataDir).catch(() => undefined);
    await dropLongestUnused(dataDir).catch(() => undefined);
  })();
  return firstLook;
}

/** Keeps a file, unless it was cleared or dropped since `clearCountBefore` or it is too large. */
export async function keepFile(
  place: KeptFilePlace,
  file: { readonly filename: string; readonly mimeType: string; readonly bytes: Uint8Array },
  clearCountBefore: number,
): Promise<void> {
  const { filename, mimeType, bytes } = file;
  const isWanted = () =>
    clearCountBefore === readKeptFileClearCount(place) && mayKeepFiles(place.source);
  if (!isWanted() || bytes.byteLength === 0 || bytes.byteLength > MAX_KEPT_FILE_BYTES) return;
  const meta = Buffer.from(JSON.stringify({ filename, mimeType, keptAtMs: Date.now() }));
  const length = Buffer.alloc(META_LENGTH_BYTES);
  length.writeUInt32BE(meta.length);
  const content = Buffer.concat([length, meta, bytes]);
  const path = toPath(place);
  const unfinishedPath = `${path}.${NodeCrypto.randomBytes(4).toString("hex")}${UNFINISHED}`;
  try {
    await tidyKeptFilesOnce(place.source);
    await NodeFS.promises.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFS.promises.writeFile(unfinishedPath, content);
    if (!isWanted()) throw new KnownFailure("The files were cleared meanwhile");
    await NodeFS.promises.rename(unfinishedPath, path);
    keptBytes += content.byteLength;
    if (keptBytes > MAX_KEPT_BYTES) await dropLongestUnused(place.source.dataDir);
  } catch {
    await NodeFS.promises.rm(unfinishedPath, { force: true }).catch(() => undefined);
  }
}

/** Deletes a kept file its provider no longer hands out. */
export async function dropKeptFile(place: KeptFilePlace): Promise<void> {
  const path = toPath(place);
  dropCounts.set(path, (dropCounts.get(path) ?? 0) + 1);
  await NodeFS.promises.rm(path, { force: true }).catch(() => undefined);
}

/** Deletes every kept file. */
export async function clearKeptFiles(dataDir: string): Promise<void> {
  clearCount += 1;
  await removeFolders(dataDir, new Set());
  clearCount += 1;
  keptBytes = 0;
}
