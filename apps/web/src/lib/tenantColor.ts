const TENANT_ACCENT_COLORS: ReadonlyArray<string> = [
  "#d97706",
  "#0d9488",
  "#c2410c",
  "#15803d",
  "#be123c",
  "#0369a1",
  "#65a30d",
  "#78716c",
];

/** Derives a stable accent color hex string for a tenant identifier. */
export function tenantAccentColor(tenantId: string): string {
  let hash = 2166136261;
  for (let index = 0; index < tenantId.length; index += 1) {
    hash ^= tenantId.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const bucket = (hash >>> 0) % TENANT_ACCENT_COLORS.length;
  return TENANT_ACCENT_COLORS[bucket] ?? "#d97706";
}
