import type { AccountId } from "@airdust/contracts";

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const TIE_BITS_MULTIPLIER = 1_048_576;
const TIE_MASK = 0xfffff;
const MAX_SAFE_EVENT_SEC = 8_000_000_000;

function fnv1aHex(input: string): string {
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Produces a deterministic single-token alphanumeric key for an account identifier. For FTS5 table
 * isolation, prefer `toPartitionTableName` keyed on monotonic integer `accounts.seq`.
 */
export function toAccountIndexKey(accountId: AccountId): string {
  return `acc${fnv1aHex(accountId)}`;
}

/** Builds a validated, collision-free per-account FTS5 table identifier from `accounts.seq`. */
export function toPartitionTableName(kind: "body" | "head", seq: number): string {
  if (!Number.isSafeInteger(seq) || seq <= 0) {
    throw new RangeError(`Invalid account partition sequence: ${String(seq)}`);
  }
  return `fts_${kind}_${String(seq)}`;
}

/**
 * Packs event timestamp seconds and a 20-bit tie-breaker into a safe monotonic SQLite rowid so
 * `ORDER BY rowid DESC` preserves chronological recency even after out-of-order backfill.
 */
export function packEventRowid(createdAtMs: number, tie: number): number {
  const rawSec = Number.isFinite(createdAtMs) ? Math.floor(createdAtMs / 1000) : 0;
  const sec = Math.min(MAX_SAFE_EVENT_SEC, Math.max(0, rawSec));
  return sec * TIE_BITS_MULTIPLIER + (tie & TIE_MASK);
}

/** True for the stand-in row shown for a chat app that has not been unlocked yet. */
export function isPlaceholderAccount(accountId: string): boolean {
  return accountId.endsWith(":detected");
}

/**
 * Names the sign-in that calls of a chat account are made with. The tenants of one person in Teams
 * share a sign-in, so it goes by their address, and in Slack every account has its own.
 */
export function nameCallSignIn(account: {
  readonly id: string;
  readonly source: string;
  readonly address: string;
}): string {
  const { id, source, address } = account;
  return source === "teams" && address !== "" ? address.toLowerCase() : id;
}
