// @effect-diagnostics nodeBuiltinImport:off
import * as NodeZlib from "node:zlib";

const ZSTD_THRESHOLD_BYTES = 512;
const ZSTD_MIN_RATIO = 0.95;
const ZSTD_LEVEL = 1;

/** Encoded blob record stored in `item_blobs`. */
export interface EncodedBlob {
  readonly codec: 0 | 1;
  readonly bytes: Buffer;
}

/**
 * Encodes a UTF-8 JSON payload using Zstd level 1 when `>= 512 B` and compression shrinks by `>=
 * 5%`.
 */
export function encodeLosslessBlob(payload: unknown): EncodedBlob {
  const raw = Buffer.from(JSON.stringify(payload), "utf8");
  if (raw.length < ZSTD_THRESHOLD_BYTES) {
    return { codec: 0, bytes: raw };
  }
  const compressed = NodeZlib.zstdCompressSync(raw, {
    params: { [NodeZlib.constants.ZSTD_c_compressionLevel]: ZSTD_LEVEL },
  });
  if (compressed.length < raw.length * ZSTD_MIN_RATIO) {
    return { codec: 1, bytes: compressed };
  }
  return { codec: 0, bytes: raw };
}

/** Decodes a `node:sqlite` `Uint8Array` blob without redundant copying. */
export function decodeLosslessBlob(codec: number, rawBytes: Uint8Array): unknown {
  const view = Buffer.from(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
  const plain = codec === 1 ? NodeZlib.zstdDecompressSync(view) : view;
  return JSON.parse(plain.toString("utf8")) as unknown;
}
