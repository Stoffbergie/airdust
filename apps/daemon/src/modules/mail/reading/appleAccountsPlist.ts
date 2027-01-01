import { parseBuffer } from "bplist-parser";

const KEYED_ARCHIVER_NULL = "$null";
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePlistBuffer(value: unknown): unknown {
  if (!(value instanceof Uint8Array)) return null;
  try {
    const [root] = parseBuffer(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    return root;
  } catch {
    return null;
  }
}

function resolveArchivedNode(
  objects: ReadonlyArray<unknown>,
  value: unknown,
  depth: number,
): unknown {
  if (depth > 24 || value === KEYED_ARCHIVER_NULL) return null;
  if (isRecord(value) && typeof value.UID === "number") {
    return resolveArchivedNode(objects, objects[value.UID], depth + 1);
  }
  if (!isRecord(value)) return value;
  const keys = value["NS.keys"];
  const entries = value["NS.objects"];
  if (Array.isArray(keys) && Array.isArray(entries)) {
    const result: Record<string, unknown> = {};
    keys.forEach((key, index) => {
      const name = resolveArchivedNode(objects, key, depth + 1);
      if (typeof name === "string") {
        result[name] = resolveArchivedNode(objects, entries[index], depth + 1);
      }
    });
    return result;
  }
  if (Array.isArray(entries)) {
    return entries.map((entry) => resolveArchivedNode(objects, entry, depth + 1));
  }
  return null;
}

/** Decodes a binary plist or NSKeyedArchiver blob from macOS `Accounts4.sqlite`. */
export function decodeAccountsPlistValue(value: unknown): unknown {
  const root = parsePlistBuffer(value);
  if (!isRecord(root) || !Array.isArray(root.$objects)) return root;
  const top = root.$top;
  return resolveArchivedNode(root.$objects, isRecord(top) ? top.root : null, 0);
}

function collectValidEmails(value: unknown): Array<string> {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return EMAIL_PATTERN.test(trimmed) ? [trimmed] : [];
  }
  if (Array.isArray(value)) {
    return value
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.trim())
      .filter((entry) => EMAIL_PATTERN.test(entry));
  }
  return [];
}

function extractAliasGroupAddresses(
  entry: Record<string, unknown>,
  withDisabled: boolean,
): Array<string> {
  const rawList = Array.isArray(entry.EmailAddresses)
    ? entry.EmailAddresses.filter(isRecord).filter((a) => withDisabled || a.IsEnabled !== false)
    : [];
  const sorted = [
    ...rawList.filter((a) => a.IsDefault === true),
    ...rawList.filter((a) => a.IsDefault !== true),
  ];
  const out: Array<string> = [];
  for (const item of sorted) {
    out.push(...collectValidEmails(item.EmailAddress));
  }
  return out;
}

/**
 * Extracts primary sending email addresses from a decoded `EmailAliases` plist value. Addresses
 * turned off for sending can still receive mail, and are only included `withDisabled`.
 */
export function extractEmailAliasAddresses(value: unknown, withDisabled = false): Array<string> {
  if (!Array.isArray(value)) return [];
  const enabled = value
    .filter(isRecord)
    .filter((entry) => withDisabled || entry.IsEnabled !== false);
  const ordered = [
    ...enabled.filter((entry) => entry.IsPrimary === true),
    ...enabled.filter((entry) => entry.IsPrimary !== true),
  ];
  const out: Array<string> = [];
  for (const entry of ordered) {
    out.push(...extractAliasGroupAddresses(entry, withDisabled));
  }
  return out;
}

/** Extracts valid email addresses from a single-value or array-valued plist property. */
export function extractPlistEmails(value: unknown): Array<string> {
  return collectValidEmails(value);
}
