import type { PackPart } from "../../apps/desktop/src/update/updatePack.ts";

const BLOCK = 1024;
const FACTOR = 0x01000193;

function hashBlock(bytes: Buffer, start: number): number {
  let hash = 0;
  for (let index = start; index < start + BLOCK; index += 1) {
    hash = (Math.imul(hash, FACTOR) + (bytes[index] ?? 0)) | 0;
  }
  return hash;
}

function indexBlocks(old: Buffer): Map<number, number> {
  const blocks = new Map<number, number>();
  for (let start = 0; start + BLOCK <= old.length; start += BLOCK) {
    const hash = hashBlock(old, start);
    if (!blocks.has(hash)) blocks.set(hash, start);
  }
  return blocks;
}

/** How many bytes are the same from these two places on. */
function measureSame(old: Buffer, oldStart: number, next: Buffer, nextStart: number): number {
  const longest = Math.min(old.length - oldStart, next.length - nextStart);
  let length = 0;
  while (length + BLOCK <= longest) {
    const oldBlock = old.subarray(oldStart + length, oldStart + length + BLOCK);
    if (!oldBlock.equals(next.subarray(nextStart + length, nextStart + length + BLOCK))) break;
    length += BLOCK;
  }
  while (length < longest && old[oldStart + length] === next[nextStart + length]) length += 1;
  return length;
}

/** The value of the oldest byte of a block in its hash, which leaves when the block moves on. */
function findOldestFactor(): number {
  let factor = 1;
  for (let index = 1; index < BLOCK; index += 1) factor = Math.imul(factor, FACTOR);
  return factor;
}

/**
 * Describes a file with pieces of its old version. Code that moved is found too, as a block may
 * start anywhere in the new file.
 */
export function findParts(old: Buffer, next: Buffer): ReadonlyArray<PackPart> {
  const blocks = indexBlocks(old);
  const oldestFactor = findOldestFactor();
  const parts: Array<PackPart> = [];
  let unmatchedFrom = 0;
  let start = 0;
  let hash = next.length >= BLOCK ? hashBlock(next, 0) : 0;
  while (start + BLOCK <= next.length) {
    const oldOffset = blocks.get(hash);
    const length = oldOffset === undefined ? 0 : measureSame(old, oldOffset, next, start);
    if (oldOffset !== undefined && length >= BLOCK) {
      if (start > unmatchedFrom) parts.push({ length: start - unmatchedFrom });
      parts.push({ oldOffset, length });
      start += length;
      unmatchedFrom = start;
      if (start + BLOCK <= next.length) hash = hashBlock(next, start);
      continue;
    }
    const withoutOldest = (hash - Math.imul(next[start] ?? 0, oldestFactor)) | 0;
    hash = (Math.imul(withoutOldest, FACTOR) + (next[start + BLOCK] ?? 0)) | 0;
    start += 1;
  }
  if (next.length > unmatchedFrom) parts.push({ length: next.length - unmatchedFrom });
  return parts;
}
