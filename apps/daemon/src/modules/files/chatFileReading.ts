// @effect-diagnostics globalTimers:off
import { FILE_START_BYTES } from "@airdust/shared/files/fileTypes";

import {
  keepFile,
  type KeptFilePlace,
  MAX_KEPT_FILE_BYTES,
  readKeptFileClearCount,
} from "./store/keptFiles.ts";

const SILENCE_TIMEOUT_MS = 30_000;

/** Reads a file as it is wanted, and gives up when its provider sends nothing for a while. */
export async function* readWhileComing(
  body: ReadableStream<Uint8Array>,
  abort: AbortController,
  onChunk?: (chunk: Uint8Array) => void,
) {
  const reader = body.getReader();
  const stopReading = () => void reader.cancel().catch(() => undefined);
  abort.signal.addEventListener("abort", stopReading, { once: true });
  try {
    for (;;) {
      const timer = setTimeout(() => abort.abort(), SILENCE_TIMEOUT_MS);
      const { done, value } = await reader.read().finally(() => clearTimeout(timer));
      if (done) return;
      onChunk?.(value);
      yield value;
    }
  } finally {
    stopReading();
  }
}

/** Collects a file while it is passed on, to keep it once all of it was sent. */
export function createCollector(place: KeptFilePlace) {
  const clearCount = readKeptFileClearCount(place);
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  return {
    record: (chunk: Uint8Array) => {
      size += chunk.byteLength;
      if (size <= MAX_KEPT_FILE_BYTES) chunks.push(chunk);
      else chunks.length = 0;
    },
    isTooLarge: () => size > MAX_KEPT_FILE_BYTES,
    readAll: () => Buffer.concat(chunks),
    save: async (filename: string, mimeType: string) => {
      if (size > MAX_KEPT_FILE_BYTES) return;
      await keepFile(place, { filename, mimeType, bytes: Buffer.concat(chunks) }, clearCount);
    },
  };
}

type Collector = ReturnType<typeof createCollector>;

/** Reads a whole file, or nothing of one that is too large to show. */
export async function readWithinLimit(
  { body, headers }: Response,
  collector: Collector,
  abort: AbortController,
): Promise<Buffer | undefined> {
  if (Number(headers.get("content-length")) > MAX_KEPT_FILE_BYTES) {
    await body?.cancel();
    return undefined;
  }
  if (body !== null) {
    for await (const chunk of readWhileComing(body, abort)) {
      collector.record(chunk);
      if (collector.isTooLarge()) return undefined;
    }
  }
  abort.signal.throwIfAborted();
  return collector.readAll();
}

/** Reads the start of a file and no further, and says whether the file ended there. */
export async function readStart(
  { body }: Response,
  collector: Collector,
  abort: AbortController,
): Promise<{ readonly bytes: Buffer; readonly isEnd: boolean }> {
  let size = 0;
  if (body !== null) {
    for await (const chunk of readWhileComing(body, abort, collector.record)) {
      size += chunk.byteLength;
      if (size > FILE_START_BYTES) break;
    }
  }
  abort.signal.throwIfAborted();
  const bytes = collector.readAll().subarray(0, FILE_START_BYTES);
  return { bytes, isEnd: size <= FILE_START_BYTES };
}
