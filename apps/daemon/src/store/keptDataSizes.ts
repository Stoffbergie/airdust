// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { KeptDataView } from "@airdust/contracts";

import { bumpChatFileCacheGeneration } from "./chatFileCache.ts";
import { readKeepRange, readKeptFlags } from "./keepRange.ts";
import { sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

const MAIL_CACHE_MS = 60_000;
const MAX_WALK_DEPTH = 16;

interface CachedSize {
  readonly path: string;
  readonly bytes: number;
  readonly measuredAt: number;
}

let cachedMail: CachedSize | undefined;

function readErrnoCode(err: unknown): string | undefined {
  return err !== null && typeof err === "object" && "code" in err
    ? String((err as { readonly code?: unknown }).code)
    : undefined;
}

async function readDirSafe(dir: string): Promise<Array<NodeFS.Dirent>> {
  try {
    return await NodeFS.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function statFileBytes(filePath: string): Promise<number> {
  try {
    const stat = await NodeFS.promises.lstat(filePath);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

async function measureDirectoryBytes(rootDir: string): Promise<number> {
  let total = 0;
  const queue: Array<{ readonly dir: string; readonly depth: number }> = [
    { dir: rootDir, depth: 0 },
  ];
  for (let i = 0; i < queue.length; i += 1) {
    const current = queue[i];
    if (current === undefined || current.depth > MAX_WALK_DEPTH) continue;
    const entries = await readDirSafe(current.dir);
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = NodePath.join(current.dir, entry.name);
      if (entry.isDirectory()) queue.push({ dir: fullPath, depth: current.depth + 1 });
      else if (entry.isFile()) total += await statFileBytes(fullPath);
    }
  }
  return total;
}

function chatFilesCacheDir(dataDir: string): string {
  return NodePath.join(dataDir, "chat-files");
}

/** Safely deletes only re-fetchable cached chat files inside `dataDir/chat-files`. */
export async function clearCachedChatFiles(dataDir: string): Promise<void> {
  bumpChatFileCacheGeneration();
  const dir = chatFilesCacheDir(dataDir);
  try {
    const stat = await NodeFS.promises.lstat(dir);
    if (!stat.isDirectory()) return;
  } catch {
    return;
  }
  const entries = await readDirSafe(dir);
  for (const entry of entries) {
    const fullPath = NodePath.join(dir, entry.name);
    try {
      await NodeFS.promises.rm(fullPath, { recursive: true, force: true });
    } catch {
      void 0;
    }
  }
  bumpChatFileCacheGeneration();
}

function measureChatStoreBytes(store: StoreDb): number {
  const items = sqlGet<{ readonly bytes: number }>(
    store.db,
    `SELECT coalesce(sum(
       length(CAST(i.snippet AS BLOB))
       + length(CAST(i.subject AS BLOB))
       + length(CAST(i.reactions_json AS BLOB))
       + coalesce(length(b.rich_ir_blob), 0)
       + coalesce(length(b.source_raw_blob), 0)
     ), 0) AS bytes
     FROM items i
     LEFT JOIN item_blobs b ON b.item_rowid = i.rowid
     WHERE i.source IN ('teams', 'slack')`,
  );
  const attachments = sqlGet<{ readonly bytes: number }>(
    store.db,
    `SELECT coalesce(sum(
       length(CAST(att.filename AS BLOB))
       + length(CAST(att.mime_type AS BLOB))
       + coalesce(length(CAST(att.storage_ref AS BLOB)), 0)
     ), 0) AS bytes
     FROM attachments att
     JOIN items i ON i.id = att.item_id
     WHERE i.source IN ('teams', 'slack')`,
  );
  const pictures = sqlGet<{ readonly bytes: number }>(
    store.db,
    `SELECT coalesce(sum(length(p.bytes)), 0) AS bytes
     FROM person_pictures p
     JOIN accounts a ON a.id = p.account_id
     WHERE a.source IN ('teams', 'slack')`,
  );
  return (items?.bytes ?? 0) + (attachments?.bytes ?? 0) + (pictures?.bytes ?? 0);
}

async function measureMailBytes(
  mode: "live" | "local-fixtures",
  dataDir: string,
): Promise<number | null> {
  const mailDir =
    mode === "live"
      ? NodePath.join(NodeOS.homedir(), "Library", "Mail")
      : NodePath.join(dataDir, "local-fixtures", "Mail");
  const now = Date.now();
  if (
    cachedMail !== undefined &&
    cachedMail.path === mailDir &&
    now - cachedMail.measuredAt < MAIL_CACHE_MS
  ) {
    return cachedMail.bytes;
  }
  try {
    await NodeFS.promises.readdir(mailDir);
  } catch (err) {
    const code = readErrnoCode(err);
    if (code === "ENOENT") return 0;
    return null;
  }
  const bytes = await measureDirectoryBytes(mailDir);
  cachedMail = { path: mailDir, bytes, measuredAt: now };
  return bytes;
}

/** Reads the kept-data settings and real disk sizes for Mail (read-only), chats, and cached files. */
export async function readKeptDataView(
  store: StoreDb,
  dataDir: string,
  mode: "live" | "local-fixtures",
): Promise<KeptDataView> {
  const range = readKeepRange(store);
  const { keepChats, keepFiles } = readKeptFlags(store);
  const [mailBytes, fileBytes] = await Promise.all([
    measureMailBytes(mode, dataDir),
    measureDirectoryBytes(chatFilesCacheDir(dataDir)),
  ]);
  return {
    range,
    keepChats,
    keepFiles,
    mailBytes,
    chatBytes: measureChatStoreBytes(store),
    fileBytes,
    mailReadOnly: true,
  };
}
