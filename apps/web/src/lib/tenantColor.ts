const TENANT_ACCENT_COLORS: ReadonlyArray<string> = [
  "#2563eb",
  "#0d9488",
  "#7c3aed",
  "#d97706",
  "#db2777",
  "#059669",
  "#4f46e5",
  "#ea580c",
];

/** Derives a stable accent color hex string for a tenant identifier. */
export function tenantAccentColor(tenantId: string): string {
  let hash = 2166136261;
  for (let index = 0; index < tenantId.length; index += 1) {
    hash ^= tenantId.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const bucket = (hash >>> 0) % TENANT_ACCENT_COLORS.length;
  return TENANT_ACCENT_COLORS[bucket] ?? "#2563eb";
}
