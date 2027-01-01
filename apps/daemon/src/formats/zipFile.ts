// @effect-diagnostics extendsNativeError:off nodeBuiltinImport:off
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";

const END_SIGNATURE = 0x06054b50;
const ENTRY_SIGNATURE = 0x02014b50;
const END_LENGTH = 22;
const LONGEST_COMMENT = 65_535;
const STORED = 0;
const DEFLATED = 8;
/** What the parts of one file may grow to together, as a small file can unpack to far more. */
const MAX_UNPACKED_BYTES = 80 * 1024 * 1024;

const inflate = NodeUtil.promisify<Buffer, NodeZlib.ZlibOptions, Buffer>(NodeZlib.inflateRaw);

/** The parts of a file are too large together to be read. Has the code of a part that is by itself. */
class ZipTooLarge extends Error {
  readonly code = "ERR_BUFFER_TOO_LARGE";
}

interface ZipEntry {
  readonly method: number;
  readonly checksum: number;
  readonly packedBytes: number;
  readonly headerAt: number;
}

function findEnd(zip: Buffer): number {
  const first = Math.max(0, zip.length - END_LENGTH - LONGEST_COMMENT);
  for (let at = zip.length - END_LENGTH; at >= first; at -= 1) {
    if (zip.readUInt32LE(at) === END_SIGNATURE) return at;
  }
  throw new Error("This is not a zip file");
}

function listEntries(zip: Buffer): ReadonlyMap<string, ZipEntry> {
  const end = findEnd(zip);
  const entries = new Map<string, ZipEntry>();
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    if (zip.readUInt32LE(at) !== ENTRY_SIGNATURE) throw new Error("This zip file is damaged");
    const nameLength = zip.readUInt16LE(at + 28);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    entries.set(name, {
      method: zip.readUInt16LE(at + 10),
      checksum: zip.readUInt32LE(at + 16),
      packedBytes: zip.readUInt32LE(at + 20),
      headerAt: zip.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return entries;
}

async function unpack(
  zip: Buffer,
  { method, packedBytes, headerAt }: ZipEntry,
  maxOutputLength: number,
): Promise<Buffer> {
  const start = headerAt + 30 + zip.readUInt16LE(headerAt + 26) + zip.readUInt16LE(headerAt + 28);
  const packed = zip.subarray(start, start + packedBytes);
  if (method === STORED && packed.length <= maxOutputLength) return packed;
  if (method === STORED) throw new ZipTooLarge();
  if (method !== DEFLATED) throw new Error("This zip file is packed in an unknown way");
  return inflate(packed, { maxOutputLength });
}

/** Reads one part of a zip file as text, or nothing when it has no such part. */
export type ReadPart = (name: string) => Promise<string | undefined>;

/** Opens a zip file to read its parts, which fails once they are too large together. */
export function openZip(zip: Buffer): ReadPart {
  const entries = listEntries(zip);
  let bytesLeft = MAX_UNPACKED_BYTES;
  return async (name) => {
    const entry = entries.get(name);
    if (entry === undefined) return undefined;
    if (bytesLeft <= 0) throw new ZipTooLarge();
    const part = await unpack(zip, entry, bytesLeft);
    if (NodeZlib.crc32(part) !== entry.checksum) throw new Error("This zip file is damaged");
    bytesLeft -= part.length;
    return part.toString("utf8");
  };
}
