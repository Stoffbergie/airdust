import type { AccountId } from "@airdust/contracts";

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function fnv1aHex(input: string): string {
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Produces a single lowercase alphanumeric FTS5 token for an account id so scoped queries intersect
 * the FTS5 inverted index directly without tokenizer splitting or post-filtering.
 */
export function toAccountIndexKey(accountId: AccountId): string {
  return `acc${fnv1aHex(accountId)}`;
}
