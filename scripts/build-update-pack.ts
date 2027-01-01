// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import {
  applyUpdatePack,
  hashBytes,
  LIST_SIZE_BYTES,
  type PackedFile,
  type PackList,
} from "../apps/desktop/src/update/updatePack.ts";
import { findParts } from "./lib/findParts.ts";

const COMPRESSION_LEVEL = 19;

interface AppFile {
  readonly mode: number;
  readonly sha256: string;
}

interface AppContents {
  readonly files: ReadonlyMap<string, AppFile>;
  /** Folders and links. A pack does not change those. */
  readonly frame: string;
}

/**
 * Every path in a folder. It does not go through links, as those lead to files that are listed
 * already.
 */
function listPaths(folder: string): ReadonlyArray<string> {
  return NodeFS.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = NodePath.join(folder, entry.name);
    return entry.isDirectory() ? [path, ...listPaths(path)] : [path];
  });
}

function readApp(app: string): AppContents {
  const files = new Map<string, AppFile>();
  const frame: Array<string> = [];
  for (const full of listPaths(app)) {
    const path = NodePath.relative(app, full);
    const stats = NodeFS.lstatSync(full);
    const mode = stats.mode & 0o777;
    if (stats.isFile()) files.set(path, { mode, sha256: hashBytes(NodeFS.readFileSync(full)) });
    else frame.push(`${path} ${stats.isSymbolicLink() ? NodeFS.readlinkSync(full) : String(mode)}`);
  }
  return { files, frame: frame.sort().join("\n") };
}

function isSameApp(one: AppContents, other: AppContents): boolean {
  if (one.frame !== other.frame || one.files.size !== other.files.size) return false;
  return [...one.files].every(([path, { mode, sha256 }]) => {
    const match = other.files.get(path);
    return match?.mode === mode && match.sha256 === sha256;
  });
}

function buildPack(oldApp: string, newApp: string): Buffer {
  const before = readApp(oldApp);
  const after = readApp(newApp);
  if (before.frame !== after.frame) throw new Error("Folders or links changed, so no pack fits.");
  const changed: Array<PackedFile> = [];
  const bytes: Array<Buffer> = [];
  for (const [path, file] of after.files) {
    const old = before.files.get(path);
    if (old?.sha256 === file.sha256 && old.mode === file.mode) continue;
    const next = NodeFS.readFileSync(NodePath.join(newApp, path));
    const oldBytes =
      old === undefined ? Buffer.alloc(0) : NodeFS.readFileSync(NodePath.join(oldApp, path));
    const parts = findParts(oldBytes, next);
    changed.push({ path, ...file, ...(old && { oldSha256: old.sha256 }), parts });
    let position = 0;
    for (const { oldOffset, length } of parts) {
      if (oldOffset === undefined) bytes.push(next.subarray(position, position + length));
      position += length;
    }
  }
  const removed = [...before.files.keys()].filter((path) => !after.files.has(path));
  const list = Buffer.from(JSON.stringify({ changed, removed } satisfies PackList));
  const listSize = Buffer.alloc(LIST_SIZE_BYTES);
  listSize.writeUInt32BE(list.length);
  const level = { [NodeZlib.constants.ZSTD_c_compressionLevel]: COMPRESSION_LEVEL };
  return NodeZlib.zstdCompressSync(Buffer.concat([listSize, list, ...bytes]), { params: level });
}

async function main(): Promise<void> {
  const [oldApp, newApp, pack] = process.argv.slice(2);
  if (oldApp === undefined || newApp === undefined || pack === undefined) {
    throw new Error("Usage: build-update-pack.ts <old Airdust.app> <new Airdust.app> <pack>");
  }
  NodeFS.writeFileSync(pack, buildPack(oldApp, newApp));
  const proof = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "airdust-pack-"));
  try {
    const made = NodePath.join(proof, "Airdust.app");
    await applyUpdatePack(NodeFS.promises, { pack, oldApp, newApp: made });
    if (!isSameApp(readApp(made), readApp(newApp))) throw new Error("The pack gives another app.");
  } catch (error) {
    NodeFS.rmSync(pack, { force: true });
    throw error;
  } finally {
    NodeFS.rmSync(proof, { recursive: true, force: true });
  }
  console.log(`The pack is ${(NodeFS.statSync(pack).size / 1e6).toFixed(1)} MB`);
}

await main();
