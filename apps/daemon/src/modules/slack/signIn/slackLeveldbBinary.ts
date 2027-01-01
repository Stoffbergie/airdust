// @effect-diagnostics nodeBuiltinImport:off
const LEVELDB_MAGIC = [0x57, 0xfb, 0x80, 0x8b, 0x24, 0x75, 0x47, 0xdb] as const;
const LEVELDB_FOOTER_SIZE = 48;
const LEVELDB_TRAILER_SIZE = 5;
const LEVELDB_LOG_BLOCK_SIZE = 32_768;
const LEVELDB_LOG_HEADER_SIZE = 7;
const MAX_SNAPPY_BYTES = 32 * 1024 * 1024;

interface VarintRead {
  readonly value: number;
  readonly nextPos: number;
}

interface SnappyCursor {
  srcPos: number;
  dstPos: number;
}

function readVarint(buf: Uint8Array, start: number, limit: number): VarintRead | undefined {
  let value = 0;
  let mult = 1;
  let pos = start;
  for (let i = 0; i < 10 && pos < limit; i += 1) {
    const byte = buf[pos] ?? 0;
    pos += 1;
    value += (byte & 0x7f) * mult;
    if ((byte & 0x80) === 0) {
      return Number.isSafeInteger(value) ? { value, nextPos: pos } : undefined;
    }
    mult *= 128;
  }
  return undefined;
}

function readUInt32LE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] ?? 0) |
      ((buf[offset + 1] ?? 0) << 8) |
      ((buf[offset + 2] ?? 0) << 16) |
      ((buf[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

function readSnappyLiteralLength(
  src: Uint8Array,
  tag: number,
  pos: number,
): VarintRead | undefined {
  const lenCode = tag >>> 2;
  if (lenCode < 60) return { value: lenCode + 1, nextPos: pos };
  const extraBytes = lenCode - 59;
  if (pos + extraBytes > src.length) return undefined;
  let value = 0;
  let mult = 1;
  for (let i = 0; i < extraBytes; i += 1) {
    value += (src[pos + i] ?? 0) * mult;
    mult *= 256;
  }
  return { value: value + 1, nextPos: pos + extraBytes };
}

function readSnappyCopySpec(
  src: Uint8Array,
  tag: number,
  pos: number,
): { readonly len: number; readonly offset: number; readonly nextPos: number } | undefined {
  const tagType = tag & 0x03;
  if (tagType === 1) {
    if (pos >= src.length) return undefined;
    return {
      len: ((tag >>> 2) & 0x07) + 4,
      offset: ((tag & 0xe0) << 3) | (src[pos] ?? 0),
      nextPos: pos + 1,
    };
  }
  if (tagType === 2) {
    if (pos + 2 > src.length) return undefined;
    return {
      len: (tag >>> 2) + 1,
      offset: (src[pos] ?? 0) | ((src[pos + 1] ?? 0) << 8),
      nextPos: pos + 2,
    };
  }
  if (pos + 4 > src.length) return undefined;
  return {
    len: (tag >>> 2) + 1,
    offset: readUInt32LE(src, pos),
    nextPos: pos + 4,
  };
}

function applySnappyLiteral(
  src: Uint8Array,
  dst: Uint8Array,
  tag: number,
  cursor: SnappyCursor,
): boolean {
  const lit = readSnappyLiteralLength(src, tag, cursor.srcPos);
  if (lit === undefined) return false;
  if (lit.nextPos + lit.value > src.length || cursor.dstPos + lit.value > dst.length) {
    return false;
  }
  dst.set(src.subarray(lit.nextPos, lit.nextPos + lit.value), cursor.dstPos);
  cursor.srcPos = lit.nextPos + lit.value;
  cursor.dstPos += lit.value;
  return true;
}

function applySnappyCopy(
  src: Uint8Array,
  dst: Uint8Array,
  tag: number,
  cursor: SnappyCursor,
): boolean {
  const copy = readSnappyCopySpec(src, tag, cursor.srcPos);
  if (copy === undefined || copy.offset === 0 || copy.offset > cursor.dstPos) return false;
  if (cursor.dstPos + copy.len > dst.length) return false;
  for (let i = 0; i < copy.len; i += 1) {
    dst[cursor.dstPos + i] = dst[cursor.dstPos - copy.offset + i] ?? 0;
  }
  cursor.srcPos = copy.nextPos;
  cursor.dstPos += copy.len;
  return true;
}

/** Decompresses a raw Snappy block (as used inside LevelDB `.ldb` SSTable blocks). */
export function decompressSnappy(src: Uint8Array): Uint8Array | undefined {
  const header = readVarint(src, 0, src.length);
  if (header === undefined || header.value > MAX_SNAPPY_BYTES) return undefined;
  const dst = new Uint8Array(header.value);
  const cursor: SnappyCursor = { srcPos: header.nextPos, dstPos: 0 };
  while (cursor.srcPos < src.length) {
    const tag = src[cursor.srcPos] ?? 0;
    cursor.srcPos += 1;
    const ok =
      (tag & 0x03) === 0
        ? applySnappyLiteral(src, dst, tag, cursor)
        : applySnappyCopy(src, dst, tag, cursor);
    if (!ok) return undefined;
  }
  return cursor.dstPos === dst.length ? dst : undefined;
}

function hasLeveldbMagic(fileBytes: Uint8Array): boolean {
  if (fileBytes.length < LEVELDB_FOOTER_SIZE) return false;
  const magicStart = fileBytes.length - LEVELDB_MAGIC.length;
  for (let i = 0; i < LEVELDB_MAGIC.length; i += 1) {
    if (fileBytes[magicStart + i] !== LEVELDB_MAGIC[i]) return false;
  }
  return true;
}

function readBlockHandle(
  buf: Uint8Array,
  start: number,
  limit: number,
): { readonly offset: number; readonly size: number; readonly nextPos: number } | undefined {
  const offsetRead = readVarint(buf, start, limit);
  if (offsetRead === undefined) return undefined;
  const sizeRead = readVarint(buf, offsetRead.nextPos, limit);
  if (sizeRead === undefined) return undefined;
  return { offset: offsetRead.value, size: sizeRead.value, nextPos: sizeRead.nextPos };
}

function readLeveldbBlock(
  fileBytes: Uint8Array,
  offset: number,
  size: number,
): Uint8Array | undefined {
  if (offset < 0 || size < 0 || offset + size + LEVELDB_TRAILER_SIZE > fileBytes.length) {
    return undefined;
  }
  const compressionType = fileBytes[offset + size];
  const payload = fileBytes.subarray(offset, offset + size);
  if (compressionType === 0) return payload;
  if (compressionType === 1) return decompressSnappy(payload);
  return undefined;
}

function readIndexEntryValue(
  indexBlock: Uint8Array,
  pos: number,
  entriesEnd: number,
): { readonly valueStart: number; readonly valueEnd: number } | undefined {
  const shared = readVarint(indexBlock, pos, entriesEnd);
  if (shared === undefined) return undefined;
  const nonShared = readVarint(indexBlock, shared.nextPos, entriesEnd);
  if (nonShared === undefined) return undefined;
  const valLen = readVarint(indexBlock, nonShared.nextPos, entriesEnd);
  if (valLen === undefined) return undefined;
  const valueStart = valLen.nextPos + nonShared.value;
  const valueEnd = valueStart + valLen.value;
  return valueEnd <= entriesEnd ? { valueStart, valueEnd } : undefined;
}

/** Extracts uncompressed data blocks from a LevelDB `.ldb` SSTable file. */
export function extractLeveldbTableBlocks(fileBytes: Uint8Array): ReadonlyArray<Uint8Array> {
  if (!hasLeveldbMagic(fileBytes)) return [];
  const footerStart = fileBytes.length - LEVELDB_FOOTER_SIZE;
  const metaHandle = readBlockHandle(fileBytes, footerStart, fileBytes.length - 8);
  if (metaHandle === undefined) return [];
  const indexHandle = readBlockHandle(fileBytes, metaHandle.nextPos, fileBytes.length - 8);
  if (indexHandle === undefined) return [];
  const indexBlock = readLeveldbBlock(fileBytes, indexHandle.offset, indexHandle.size);
  if (indexBlock === undefined || indexBlock.length < 4) return [];
  const restartsBytes = (readUInt32LE(indexBlock, indexBlock.length - 4) + 1) * 4;
  if (restartsBytes > indexBlock.length) return [];
  const entriesEnd = indexBlock.length - restartsBytes;
  const blocks: Array<Uint8Array> = [];
  let pos = 0;
  while (pos < entriesEnd) {
    const entry = readIndexEntryValue(indexBlock, pos, entriesEnd);
    if (entry === undefined) break;
    const dataHandle = readBlockHandle(indexBlock, entry.valueStart, entry.valueEnd);
    const dataBlock =
      dataHandle !== undefined
        ? readLeveldbBlock(fileBytes, dataHandle.offset, dataHandle.size)
        : undefined;
    if (dataBlock !== undefined) blocks.push(dataBlock);
    pos = entry.valueEnd;
  }
  return blocks;
}

function appendLogFragment(
  recordType: number,
  chunk: Uint8Array,
  pending: Array<Uint8Array>,
  records: Array<Uint8Array>,
): void {
  if (recordType === 1) {
    records.push(chunk);
    pending.length = 0;
    return;
  }
  if (recordType === 2) {
    pending.length = 0;
    pending.push(chunk);
    return;
  }
  if (recordType === 3 && pending.length > 0) {
    pending.push(chunk);
    return;
  }
  if (recordType === 4 && pending.length > 0) {
    pending.push(chunk);
    records.push(Buffer.concat(pending));
    pending.length = 0;
  }
}

/** Reassembles logical WAL records from a LevelDB `.log` file. */
export function extractLeveldbLogRecords(fileBytes: Uint8Array): ReadonlyArray<Uint8Array> {
  const records: Array<Uint8Array> = [];
  const pending: Array<Uint8Array> = [];
  for (let blockStart = 0; blockStart < fileBytes.length; blockStart += LEVELDB_LOG_BLOCK_SIZE) {
    const blockEnd = Math.min(blockStart + LEVELDB_LOG_BLOCK_SIZE, fileBytes.length);
    let pos = blockStart;
    while (pos + LEVELDB_LOG_HEADER_SIZE <= blockEnd) {
      const len = (fileBytes[pos + 4] ?? 0) | ((fileBytes[pos + 5] ?? 0) << 8);
      const recordType = fileBytes[pos + 6] ?? 0;
      const dataStart = pos + LEVELDB_LOG_HEADER_SIZE;
      const dataEnd = dataStart + len;
      if (recordType === 0 || dataEnd > blockEnd) break;
      appendLogFragment(recordType, fileBytes.subarray(dataStart, dataEnd), pending, records);
      pos = dataEnd;
    }
  }
  return records;
}
