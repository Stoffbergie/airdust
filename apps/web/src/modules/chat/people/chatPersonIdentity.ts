import type { AvatarTint, ChatPersonView } from "@airdust/contracts";

const TINTS: ReadonlyArray<AvatarTint> = ["a", "b", "c", "d", "e", "f", "g"];

/** Known fields from the message or mention while the card loads full details. */
export interface ChatPersonFallback {
  readonly name: string;
  readonly initials?: string | undefined;
  readonly tint?: AvatarTint | undefined;
  readonly avatarUrl?: string | undefined;
  /** What an app is, which nobody else says. */
  readonly role?: string | undefined;
  readonly email?: string | undefined;
  readonly isSelf?: boolean | undefined;
}

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : (parts[0]?.[1] ?? "");
  return `${first}${last}`.toUpperCase();
}

function tintFromName(name: string): AvatarTint {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) % TINTS.length;
  return TINTS[Math.abs(hash) % TINTS.length] ?? "a";
}

/** Leaves out the number of someone who is already called by it. */
function describeRole(name: string, role: string | undefined): string | undefined {
  const isNumber = (text: string) => /\d/.test(text) && !/\p{L}/u.test(text);
  if (role === undefined || !isNumber(name) || !isNumber(role)) return role;
  return name.replaceAll(/\D/g, "") === role.replaceAll(/\D/g, "") ? undefined : role;
}

/** Who someone is, from what is known about them and what stood there before that was read. */
export function resolvePersonIdentity(person: ChatPersonView | null, fallback: ChatPersonFallback) {
  const name = person?.name ?? (fallback.name || "Unknown");
  return {
    name,
    role: describeRole(name, fallback.role ?? person?.role),
    email: person?.email ?? fallback.email,
    initials: fallback.initials ?? initialsFromName(name),
    tint: fallback.tint ?? tintFromName(name),
    avatarUrl: person?.avatarUrl ?? fallback.avatarUrl,
  };
}
