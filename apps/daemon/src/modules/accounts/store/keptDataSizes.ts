// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import type { KeptDataView } from "@airdust/contracts";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { CHAT_SOURCES_SQL } from "../../chat/store/chatSourcesSql.ts";
import { readKeepRange, readKeptFlags } from "../../chat/store/messages/keepRange.ts";
import { keptFilesFolder } from "../../files/store/keptFiles.ts";

const MAIL_CACHE_MS = 60_000;
const MAX_WALK_DEPTH = 16;
const ROWS_PER_PART = 250;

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

/** Adds up a table one part at a time, and lets the daemon answer requests in between. */
async function sumInParts(
  store: StoreDb,
  table: "items" | "attachments",
  bytesOfPart: string,
): Promise<number> {
  const readPart = store.db.prepare(
    `WITH part AS (SELECT rowid AS row, * FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT ?)
     SELECT (SELECT max(row) FROM part) AS last, (${bytesOfPart}) AS bytes`,
  );
  let total = 0;
  let part = readPart.get(0, ROWS_PER_PART);
  while (typeof part?.["last"] === "number") {
    total += Number(part["bytes"]);
    await NodeTimersPromises.setImmediate();
    part = readPart.get(part["last"], ROWS_PER_PART);
  }
  return total;
}

async function measureChatStoreBytes(store: StoreDb): Promise<number> {
  const messages = await sumInParts(
    store,
    "items",
    `SELECT coalesce(sum(
       length(CAST(part.snippet AS BLOB))
       + length(CAST(part.subject AS BLOB))
       + length(CAST(part.reactions_json AS BLOB))
       + coalesce(length(b.rich_ir_blob), 0)
       + coalesce(length(b.source_raw_blob), 0)
     ), 0)
     FROM part LEFT JOIN item_blobs b ON b.item_rowid = part.row
     WHERE part.source IN (${CHAT_SOURCES_SQL})`,
  );
  const attachments = await sumInParts(
    store,
    "attachments",
    `SELECT coalesce(sum(
       length(CAST(part.filename AS BLOB))
       + length(CAST(part.mime_type AS BLOB))
       + coalesce(length(CAST(part.storage_ref AS BLOB)), 0)
     ), 0)
     FROM part JOIN items i ON i.id = part.item_id
     WHERE i.source IN (${CHAT_SOURCES_SQL})`,
  );
  const pictures = sqlGet<{ readonly bytes: number }>(
    store.db,
    `SELECT coalesce(sum(length(p.bytes)), 0) AS bytes
     FROM person_pictures p
     JOIN accounts a ON a.id = p.account_id
     WHERE a.source IN (${CHAT_SOURCES_SQL})`,
  );
  return messages + attachments + (pictures?.bytes ?? 0);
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
    measureDirectoryBytes(keptFilesFolder(dataDir)),
  ]);
  return {
    range,
    keepChats,
    keepFiles,
    mailBytes,
    chatBytes: await measureChatStoreBytes(store),
    fileBytes,
    mailReadOnly: true,
  };
}
