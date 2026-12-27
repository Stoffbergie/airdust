// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { readKeptFlags } from "./keepRange.ts";
import { sqlAll } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

/** Maximum size of a single file kept on this Mac. */
export const MAX_KEPT_FILE_BYTES = 50 * 1024 * 1024;
const MAX_KEPT_BYTES = 1024 * 1024 * 1024;
const KEPT_AFTER_CLEANING_BYTES = 0.9 * MAX_KEPT_BYTES;
const META_LENGTH_BYTES = 4;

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
let keptBytes = 0;
let firstLook: Promise<void> | undefined;
let cleaning: Promise<void> | undefined;

/** Counts how often the files were cleared, so one that was on its way then is not kept. */
export function readKeptFilesClearCount(): number {
  return clearCount;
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
  if (!readKeptFlags(place.source.store).keepFiles) return undefined;
  void lookOnce(place.source);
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
  const countedBefore = keptBytes;
  const files = await listKeptFiles(dataDir);
  const addedMeanwhile = keptBytes - countedBefore;
  keptBytes = files.reduce((sum, file) => sum + file.bytes, addedMeanwhile);
  if (keptBytes <= MAX_KEPT_BYTES) return;
  for (const file of files.toSorted((a, b) => a.usedAtMs - b.usedAtMs)) {
    if (keptBytes <= KEPT_AFTER_CLEANING_BYTES) return;
    await NodeFS.promises.rm(file.path, { force: true });
    keptBytes -= file.bytes;
  }
}

/** Files that finish together share one cleaning, so none of them is subtracted twice. */
function dropLongestUnused(dataDir: string): Promise<void> {
  cleaning ??= dropNow(dataDir).finally(() => {
    cleaning = undefined;
  });
  return cleaning;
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

/** Deletes the files of accounts that are no longer in Airdust, the first time any are used. */
async function lookOnce({ store, dataDir }: KeptFilesSource): Promise<void> {
  firstLook ??= (async () => {
    const accounts = sqlAll<{ readonly id: string }>(store.db, `SELECT id FROM accounts`);
    const owners = [EVERYBODY, ...accounts.map(({ id }) => id)];
    await removeFolders(dataDir, new Set(owners.map(toHash)));
    await dropLongestUnused(dataDir).catch(() => undefined);
  })();
  return firstLook;
}

/** Keeps a file, unless the files were cleared since `clearCountBefore` or it is too large. */
export async function keepFile(
  place: KeptFilePlace,
  file: { readonly filename: string; readonly mimeType: string; readonly bytes: Uint8Array },
  clearCountBefore: number,
): Promise<void> {
  const { filename, mimeType, bytes } = file;
  const isWanted = () =>
    clearCountBefore === clearCount && readKeptFlags(place.source.store).keepFiles;
  if (!isWanted() || bytes.byteLength === 0 || bytes.byteLength > MAX_KEPT_FILE_BYTES) return;
  const meta = Buffer.from(JSON.stringify({ filename, mimeType, keptAtMs: Date.now() }));
  const length = Buffer.alloc(META_LENGTH_BYTES);
  length.writeUInt32BE(meta.length);
  const path = toPath(place);
  const unfinishedPath = `${path}.${NodeCrypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    await lookOnce(place.source);
    await NodeFS.promises.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFS.promises.writeFile(unfinishedPath, Buffer.concat([length, meta, bytes]));
    if (!isWanted()) throw new Error("The files were cleared meanwhile");
    await NodeFS.promises.rename(unfinishedPath, path);
    keptBytes += bytes.byteLength;
    if (keptBytes > MAX_KEPT_BYTES) await dropLongestUnused(place.source.dataDir);
  } catch {
    await NodeFS.promises.rm(unfinishedPath, { force: true }).catch(() => undefined);
  }
}

/** Deletes every kept file. */
export async function clearKeptFiles(dataDir: string): Promise<void> {
  clearCount += 1;
  await removeFolders(dataDir, new Set());
  clearCount += 1;
  keptBytes = 0;
}
