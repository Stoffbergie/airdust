/** Canonicalizes a Teams user MRI into a stable lowercase identifier for map keys. */
export function canonicalMri(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) return "";
  const slashIndex = trimmed.lastIndexOf("/contacts/");
  if (slashIndex >= 0) {
    return trimmed.slice(slashIndex + "/contacts/".length);
  }
  const usersIndex = trimmed.lastIndexOf("/users/");
  if (usersIndex >= 0) {
    return trimmed.slice(usersIndex + "/users/".length);
  }
  return trimmed;
}

/**
 * Normalizes a Teams `skypeId` or user MRI (`orgid:...` or `8:orgid:...`) to its canonical `8:`
 * MRI.
 */
export function canonicalUserMri(raw: string): string {
  const canon = canonicalMri(raw);
  if (canon.length === 0) return "";
  return canon.startsWith("8:") ? canon : `8:${canon}`;
}

/** Extracts the bare user id from an `8:orgid:...` or `8:live:...` MRI. */
export function mriObjectId(raw: string): string | null {
  const canon = canonicalMri(raw);
  const match = /^8:(?:orgid|live|teamsvisitor):([a-f0-9-]{8,})$/i.exec(canon);
  return match?.[1] ?? null;
}

/** Derives a human-readable display name from a UPN like `dirk.beukes@company.com`. */
export function displayNameFromUpn(upn: string): string {
  const local = upn.split("@")[0]?.trim() ?? "";
  if (local.length === 0) return upn;
  const parts = local
    .split(/[._-]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) return upn;
  return parts
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1).toLowerCase()}`)
    .join(" ");
}

/** Computes up to two uppercase initials for avatar fallbacks. */
export function initialsFromLabel(label: string): string {
  const words = label
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) return "?";
  if (words.length === 1) {
    return (words[0] ?? "?").slice(0, 2).toUpperCase();
  }
  const first = words[0]?.slice(0, 1) ?? "";
  const last = words[words.length - 1]?.slice(0, 1) ?? "";
  return `${first}${last}`.toUpperCase();
}
