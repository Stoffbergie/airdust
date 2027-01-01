import type { AvatarTint } from "@airdust/contracts";

const TINTS: ReadonlyArray<AvatarTint> = ["a", "b", "c", "d", "e"];

/** Picks a deterministic avatar tint and initials for a sender display name. */
export function buildSenderVisual(name: string): {
  readonly initials: string;
  readonly tint: AvatarTint;
} {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w, index) => w.length > 0 && (index === 0 || !w.startsWith("(")));
  const first = words[0]?.[0] ?? "?";
  const second = words.length > 1 ? (words[1]?.[0] ?? "") : (words[0]?.[1] ?? "");
  const initials = `${first}${second}`.toUpperCase() || "??";
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return { initials, tint: TINTS[hash % TINTS.length] ?? "a" };
}
