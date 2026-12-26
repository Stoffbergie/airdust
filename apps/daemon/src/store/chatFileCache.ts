// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

/** Maximum size of a single chat file kept in the local offline cache. */
export const MAX_CACHED_CHAT_FILE_BYTES = 50 * 1024 * 1024;

export interface OpenedCachedChatFile {
  readonly handle: NodeFS.promises.FileHandle;
  readonly filename: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

interface CacheMeta {
  readonly filename: string;
  readonly mimeType: string;
}

let cacheGeneration = 0;

/** Current clear generation; incremented whenever the chat file cache is cleared. */
export function readChatFileCacheGeneration(): number {
  return cacheGeneration;
}

/** Invalidates in-flight cache writes so they cannot repopulate a cleared cache. */
export function bumpChatFileCacheGeneration(): void {
  cacheGeneration += 1;
}

function cacheDir(dataDir: string): string {
  return NodePath.join(dataDir, "chat-files");
}

/** Stable file key for one chat attachment or preview URL in `dataDir/chat-files`. */
export function chatFileCacheKey(
  itemId: string,
  partId: string,
  isPreview: boolean,
  url: string,
): string {
  return NodeCrypto.createHash("sha256")
    .update(`${itemId}\0${partId}\0${isPreview ? "preview" : "full"}\0${url}`)
    .digest("hex");
}

/** Opens a cached chat file handle before writing HTTP headers so concurrent clears stay safe. */
export async function openCachedChatFile(
  dataDir: string,
  key: string,
): Promise<OpenedCachedChatFile | undefined> {
  const dir = cacheDir(dataDir);
  const filePath = NodePath.join(dir, `${key}.bin`);
  const metaPath = NodePath.join(dir, `${key}.json`);
  let handle: NodeFS.promises.FileHandle | undefined;
  try {
    const rawMeta = await NodeFS.promises.readFile(metaPath, "utf8");
    const parsed = JSON.parse(rawMeta) as Partial<CacheMeta>;
    if (typeof parsed.filename !== "string" || typeof parsed.mimeType !== "string") {
      return undefined;
    }
    handle = await NodeFS.promises.open(filePath, "r");
    const stat = await handle.stat();
    if (!stat.isFile()) {
      await handle.close();
      return undefined;
    }
    return {
      handle,
      filename: parsed.filename,
      mimeType: parsed.mimeType,
      sizeBytes: stat.size,
    };
  } catch {
    await handle?.close().catch(() => undefined);
    return undefined;
  }
}

/** Atomically saves one chat file unless the cache was cleared while it was downloading. */
export async function writeCachedChatFile(
  target: { readonly dataDir: string; readonly key: string; readonly generation: number },
  meta: CacheMeta,
  bytes: Uint8Array,
): Promise<void> {
  const { dataDir, key, generation } = target;
  if (
    generation !== cacheGeneration ||
    bytes.byteLength === 0 ||
    bytes.byteLength > MAX_CACHED_CHAT_FILE_BYTES
  ) {
    return;
  }
  const dir = cacheDir(dataDir);
  await NodeFS.promises.mkdir(dir, { recursive: true });
  if (generation !== cacheGeneration) return;
  const suffix = `${String(process.pid)}.${NodeCrypto.randomBytes(4).toString("hex")}`;
  const tmpBin = NodePath.join(dir, `${key}.${suffix}.tmp`);
  const tmpMeta = NodePath.join(dir, `${key}.${suffix}.meta.tmp`);
  try {
    await NodeFS.promises.writeFile(tmpBin, bytes);
    await NodeFS.promises.writeFile(tmpMeta, JSON.stringify(meta), "utf8");
    if (generation !== cacheGeneration) {
      await NodeFS.promises.rm(tmpBin, { force: true }).catch(() => undefined);
      await NodeFS.promises.rm(tmpMeta, { force: true }).catch(() => undefined);
      return;
    }
    await NodeFS.promises.rename(tmpBin, NodePath.join(dir, `${key}.bin`));
    await NodeFS.promises.rename(tmpMeta, NodePath.join(dir, `${key}.json`));
  } catch {
    await NodeFS.promises.rm(tmpBin, { force: true }).catch(() => undefined);
    await NodeFS.promises.rm(tmpMeta, { force: true }).catch(() => undefined);
  }
}
