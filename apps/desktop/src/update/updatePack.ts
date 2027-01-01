// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import type * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";

const runFile = NodeUtil.promisify(NodeChildProcess.execFile);
const unpack = NodeUtil.promisify(NodeZlib.zstdDecompress);
const MAX_UNPACKED_BYTES = 512 * 1024 * 1024;
/** Stands in front of the list: how many bytes it has. */
export const LIST_SIZE_BYTES = 4;

/** Bytes that are taken from the old file, or that come with the pack when there is no offset. */
export interface PackPart {
  readonly oldOffset?: number;
  readonly length: number;
}

export interface PackedFile {
  readonly path: string;
  readonly mode: number;
  readonly sha256: string;
  readonly oldSha256?: string;
  readonly parts: ReadonlyArray<PackPart>;
}

/** What turns one version of the app into the next. Everything that is not in it stays as it is. */
export interface PackList {
  readonly changed: ReadonlyArray<PackedFile>;
  readonly removed: ReadonlyArray<string>;
}

export function hashBytes(bytes: Uint8Array): string {
  return NodeCrypto.createHash("sha256").update(bytes).digest("hex");
}

function pathInside(app: string, path: string): string {
  const full = NodePath.resolve(app, path);
  if (!full.startsWith(`${NodePath.resolve(app)}${NodePath.sep}`)) {
    throw new Error("The pack names a file outside the app.");
  }
  return full;
}

function readList(pack: Buffer): { readonly list: PackList; readonly bytes: Buffer } {
  const end = LIST_SIZE_BYTES + pack.readUInt32BE(0);
  const list = JSON.parse(pack.toString("utf8", LIST_SIZE_BYTES, end)) as PackList;
  return { list, bytes: pack.subarray(end) };
}

/** Puts a file together, and hands back how many bytes of the pack that took. */
function joinParts(file: PackedFile, old: Buffer, packed: Buffer): [Buffer, number] {
  let used = 0;
  const pieces = file.parts.map(({ oldOffset, length }) => {
    if (oldOffset !== undefined) return old.subarray(oldOffset, oldOffset + length);
    used += length;
    return packed.subarray(used - length, used);
  });
  return [Buffer.concat(pieces), used];
}

/**
 * Makes the next version out of the installed one. Throws when a file is not what the pack was made
 * for, and then the whole app has to be downloaded. The caller still checks who signed the result.
 */
export async function applyUpdatePack(
  fs: typeof NodeFS.promises,
  paths: { readonly pack: string; readonly oldApp: string; readonly newApp: string },
): Promise<void> {
  const unpacked = await unpack(await fs.readFile(paths.pack), {
    maxOutputLength: MAX_UNPACKED_BYTES,
  });
  const { list, bytes } = readList(unpacked);
  const copyAsIs = process.platform === "darwin" ? "-Rcp" : "-a";
  await fs.mkdir(NodePath.dirname(paths.newApp), { recursive: true });
  await runFile("/bin/cp", [copyAsIs, paths.oldApp, paths.newApp]);
  let position = 0;
  for (const file of list.changed) {
    const path = pathInside(paths.newApp, file.path);
    const old = file.oldSha256 === undefined ? Buffer.alloc(0) : await fs.readFile(path);
    if (file.oldSha256 !== undefined && hashBytes(old) !== file.oldSha256) {
      throw new Error(`${file.path} is not the one the pack was made for.`);
    }
    const [joined, used] = joinParts(file, old, bytes.subarray(position));
    position += used;
    if (hashBytes(joined) !== file.sha256) throw new Error(`${file.path} did not come out right.`);
    await fs.rm(path, { force: true });
    await fs.writeFile(path, joined, { mode: file.mode });
    await fs.chmod(path, file.mode);
  }
  for (const path of list.removed) await fs.rm(pathInside(paths.newApp, path));
}
