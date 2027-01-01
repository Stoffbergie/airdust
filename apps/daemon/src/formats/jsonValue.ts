/** Narrows an unknown JSON value to a plain string-keyed record. */
export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/** Narrows an unknown JSON value to a string with the spaces around it. */
export function asExactString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Narrows an unknown JSON value to a list of records, empty for anything else. */
export function asRecords(value: unknown): ReadonlyArray<Record<string, unknown>> {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

/** Narrows an unknown JSON value to a trimmed string. */
export function asString(value: unknown): string {
  return asExactString(value).trim();
}
