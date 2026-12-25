// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";

/** One decrypted cookie row read from a Chromium/Electron `Cookies` SQLite database. */
export interface ChromiumCookieRow {
  readonly host_key: string;
  readonly name: string;
  readonly encrypted_value: Uint8Array;
}

/** One active Teams JWT extracted from a local Teams 2 cookie store (kept strictly in memory). */
export interface ExtractedTeamsToken {
  readonly host: string;
  readonly name: string;
  readonly token: string;
  readonly upn?: string | undefined;
  readonly displayName?: string | undefined;
  readonly tenantId: string;
  readonly oid: string;
  readonly skypeId: string;
  readonly expiresAtMs: number;
}

/** Discovered Teams tenant account metadata (safe to store; contains zero secrets). */
export interface DiscoveredTeamsAccount {
  readonly accountId: string;
  readonly tenantId: string;
  readonly oid: string;
  readonly upn: string;
  readonly displayName: string;
  readonly skypeId: string;
}

/**
 * Opens cookies by the tag they start with. Both keys come from the same Keychain password.
 * Chromium writes `v11` for an app outside the default data folder, as Teams does since December 2026.
 */
export interface ChromiumCookieKeys {
  readonly v10: Buffer;
  readonly v11: Buffer;
}

const ENCRYPTION_TAG_LENGTH = 3;
const JWT_RE = /eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;
const BEARER_ENCODED_RE =
  /Bearer(?:%3D|%20|\s+)(eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/;

/** Derives the AES-128-CBC keys used by Chromium/Electron Safe Storage on macOS. */
export function deriveChromiumCookieKeys(safeStoragePassword: Buffer): ChromiumCookieKeys {
  const deriveKey = (salt: string) =>
    NodeCrypto.pbkdf2Sync(safeStoragePassword, salt, 1003, 16, "sha1");
  return { v10: deriveKey("saltysalt"), v11: deriveKey("pepper") };
}

/** Zeroes the keys, so they do not stay behind in memory. */
export function clearChromiumCookieKeys(keys: ChromiumCookieKeys): void {
  keys.v10.fill(0);
  keys.v11.fill(0);
}

/** Decrypts a Chromium macOS cookie value with the memory-only key its tag asks for. */
export function decryptChromiumCookieValue(encrypted: Buffer, keys: ChromiumCookieKeys): string {
  const tag = encrypted.toString("latin1", 0, ENCRYPTION_TAG_LENGTH);
  if (tag !== "v10" && tag !== "v11") return encrypted.toString("utf8");
  const iv = Buffer.alloc(16, 0x20);
  const decipher = NodeCrypto.createDecipheriv("aes-128-cbc", keys[tag], iv);
  const encryptedBody = encrypted.subarray(ENCRYPTION_TAG_LENGTH);
  const plain = Buffer.concat([decipher.update(encryptedBody), decipher.final()]);
  return plain.toString("utf8");
}

/** Decodes the JSON payload segment of a JWT without verifying its signature. */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const part = token.split(".")[1];
  if (part === undefined || part.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function nonEmptyString(val: unknown): string | undefined {
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractJwtFromCookie(raw: string): string {
  const bearerMatch = BEARER_ENCODED_RE.exec(raw);
  if (bearerMatch?.[1] !== undefined) return bearerMatch[1];
  const plainMatch = JWT_RE.exec(raw);
  return plainMatch?.[0] ?? "";
}

function parseTeamsTokenRow(
  row: ChromiumCookieRow,
  decrypted: string,
  nowSeconds: number,
): ExtractedTeamsToken | null {
  const jwt = extractJwtFromCookie(decrypted);
  if (jwt.length === 0) return null;
  const payload = decodeJwtPayload(jwt);
  if (payload === null) return null;
  const exp = typeof payload["exp"] === "number" ? payload["exp"] : 0;
  if (exp <= nowSeconds) return null;
  const tenantId = nonEmptyString(payload["tid"]);
  const oid = nonEmptyString(payload["oid"]);
  if (tenantId === undefined || oid === undefined) return null;
  const skypeId = nonEmptyString(payload["skypeid"]) ?? `orgid:${oid}`;
  const upn = nonEmptyString(payload["upn"]) ?? nonEmptyString(payload["preferred_username"]);
  const displayName = nonEmptyString(payload["name"]);
  return {
    host: row.host_key,
    name: row.name,
    token: jwt,
    upn,
    displayName,
    tenantId,
    oid,
    skypeId,
    expiresAtMs: exp * 1000,
  };
}

/** Decrypts Teams 2 cookie rows in memory and returns active JWT tokens sorted freshest first. */
export function extractTeamsTokensFromRows(
  rows: ReadonlyArray<ChromiumCookieRow>,
  keys: ChromiumCookieKeys,
  nowSeconds = Math.floor(Date.now() / 1000),
): { readonly tokens: ReadonlyArray<ExtractedTeamsToken>; readonly decryptFailures: number } {
  const tokens: Array<ExtractedTeamsToken> = [];
  let decryptFailures = 0;
  for (const row of rows) {
    let decrypted = "";
    try {
      decrypted = decryptChromiumCookieValue(Buffer.from(row.encrypted_value), keys);
    } catch {
      decryptFailures += 1;
      continue;
    }
    const parsed = parseTeamsTokenRow(row, decrypted, nowSeconds);
    if (parsed !== null) {
      tokens.push(parsed);
    }
  }
  tokens.sort((a, b) => b.expiresAtMs - a.expiresAtMs);
  return { tokens, decryptFailures };
}

/** Validates that a Teams API URL uses HTTPS on a pinned Microsoft Teams / Skype host. */
export function isTrustedTeamsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username.length > 0 || parsed.password.length > 0) return false;
    if (parsed.port.length > 0 && parsed.port !== "443") return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "teams.microsoft.com" ||
      host.endsWith(".teams.microsoft.com") ||
      host.endsWith(".skype.com") ||
      host.endsWith(".cloud.microsoft")
    );
  } catch {
    return false;
  }
}

/** Builds the canonical per-tenant Airdust account id (`teams:<tenantId>:<oid>`). */
export function formatTeamsAccountId(tenantId: string, oid: string): string {
  return `teams:${tenantId}:${oid}`;
}

/** Parses `teams:<tenantId>:<oid>` back into tenant and user object ids. */
export function parseTeamsAccountId(
  accountId: string,
): { readonly tenantId: string; readonly oid: string } | undefined {
  const parts = accountId.split(":");
  if (parts.length !== 3 || parts[0] !== "teams") return undefined;
  const tenantId = parts[1]?.trim() ?? "";
  const oid = parts[2]?.trim() ?? "";
  if (tenantId.length === 0 || oid.length === 0 || tenantId === "local") return undefined;
  return { tenantId, oid };
}
