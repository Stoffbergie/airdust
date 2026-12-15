// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off globalDate:off -- Adapter boundary reading macOS Teams 2 cookies, Keychain, and Service Worker cache.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface ExtractedToken {
  readonly host: string;
  readonly name: string;
  readonly token: string;
  readonly audience?: string;
  readonly upn?: string;
  readonly displayName?: string;
  readonly tenantId?: string;
  readonly oid?: string;
  readonly skypeId?: string;
  readonly expiresAt: string;
}

export interface DiscoveredAccount {
  readonly upn: string;
  readonly displayName?: string;
  readonly tenantId: string;
  readonly skypeId: string;
}

export interface CachedPresenceEntry {
  readonly mri: string;
  readonly availability: string;
  readonly activity: string;
}

interface CookieRow {
  readonly host_key: string;
  readonly name: string;
  readonly encrypted_value: Uint8Array;
}

const PBKDF2_SALT = Buffer.from("saltysalt");
const ENCRYPTED_PREFIX = Buffer.from("v10");
const CDL_WORKER_PREFIX =
  "https://cdl-worker/cdl-worker-cache-manager/cdl-worker-aggregated-user-data/";
const PRESENCE_CACHE_TTL_MS = 30_000;
const TOKEN_CACHE_TTL_MS = 60_000;

let cachedPresenceState: {
  expiresAt: number;
  entries: ReadonlyArray<CachedPresenceEntry>;
} | null = null;

let cachedTokenState: {
  readonly dbPath: string;
  readonly fingerprint: string;
  readonly cachedAtMs: number;
  readonly tokens: ReadonlyArray<ExtractedToken>;
} | null = null;

let inFlightKeyPromise: Promise<Buffer> | null = null;

/** Clears the in-memory Teams token cache so the next read re-parses the local Cookies store. */
export function invalidateTokenCache(): void {
  cachedTokenState = null;
}

function filterActiveTokens(tokens: ReadonlyArray<ExtractedToken>): ReadonlyArray<ExtractedToken> {
  const nowMs = Date.now();
  return tokens.filter((token) => Date.parse(token.expiresAt) > nowMs);
}

function statSidecar(filePath: string): string {
  try {
    const stats = NodeFS.statSync(filePath);
    return `${stats.mtimeMs}:${stats.size}`;
  } catch {
    return "missing";
  }
}

function readCookiesFingerprint(dbPath: string): string {
  const mainStats = NodeFS.statSync(dbPath);
  const wal = statSidecar(`${dbPath}-wal`);
  const journal = statSidecar(`${dbPath}-journal`);
  return `${mainStats.mtimeMs}:${mainStats.size}|${wal}|${journal}`;
}

function cookiesDbPath(): string {
  return NodePath.join(
    NodeOS.homedir(),
    "Library/Containers/com.microsoft.teams2/Data/Library/Application Support/Microsoft/MSTeams/EBWebView/WV2Profile_tfw/Cookies",
  );
}

function serviceWorkerCachePath(): string {
  return NodePath.join(
    NodeOS.homedir(),
    "Library/Containers/com.microsoft.teams2/Data/Library/Application Support/Microsoft/MSTeams/EBWebView/WV2Profile_tfw/Service Worker/CacheStorage",
  );
}

function cachedKeyPaths(): ReadonlyArray<string> {
  const appSupport = NodePath.join(NodeOS.homedir(), "Library/Application Support");
  return [
    NodePath.join(appSupport, "Teamdust", "teams-safe-storage-key.bin"),
    NodePath.join(appSupport, "Better Teams", "teams-safe-storage-key.bin"),
  ];
}

function readCachedDecryptionKey(): Buffer | null {
  for (const filePath of cachedKeyPaths()) {
    if (!NodeFS.existsSync(filePath)) continue;
    const key = NodeFS.readFileSync(filePath);
    if (key.length === 16) return key;
  }
  return null;
}

function writeCachedDecryptionKey(key: Buffer): void {
  const target = cachedKeyPaths()[0];
  if (target === undefined) return;
  NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
  NodeFS.writeFileSync(target, key, { mode: 0o600 });
  NodeFS.chmodSync(target, 0o600);
}

function readKeychainSafeStorageKey(): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    NodeChildProcess.execFile(
      "security",
      [
        "find-generic-password",
        "-w",
        "-s",
        "Microsoft Teams Safe Storage",
        "-a",
        "Microsoft Teams",
      ],
      { encoding: "utf8" },
      (error, stdout) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve(Buffer.from(stdout.trimEnd(), "utf8"));
      },
    );
  });
}

function getSafeStorageKey(): Promise<Buffer> {
  if (inFlightKeyPromise !== null) return inFlightKeyPromise;
  const pending = readKeychainSafeStorageKey().finally(() => {
    if (inFlightKeyPromise === pending) {
      inFlightKeyPromise = null;
    }
  });
  inFlightKeyPromise = pending;
  return pending;
}

function deriveDecryptionKey(safeStorageKey: Buffer): Buffer {
  return NodeCrypto.pbkdf2Sync(safeStorageKey, PBKDF2_SALT, 1003, 16, "sha1");
}

function decryptValue(encrypted: Buffer, key: Buffer): string {
  if (encrypted.length === 0) return "";
  if (encrypted.length < 3 || !encrypted.subarray(0, 3).equals(ENCRYPTED_PREFIX)) {
    return encrypted.toString("utf8");
  }
  const iv = Buffer.alloc(16, 0x20);
  const decipher = NodeCrypto.createDecipheriv("aes-128-cbc", key, iv);
  const decrypted = Buffer.concat([decipher.update(encrypted.subarray(3)), decipher.final()]);
  return decrypted.toString("utf8");
}

function extractJwt(raw: string): string {
  const jwtPart = "eyJ[A-Za-z0-9_-]+\\.eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+";
  for (const pattern of [`Bearer%3D(${jwtPart})`, `Bearer%20(${jwtPart})`, `(${jwtPart})`]) {
    const match = new RegExp(pattern).exec(raw);
    if (match?.[1]) return match[1];
  }
  return "";
}

/** Decodes the JSON payload segment of a JWT without verifying its signature. */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }
}

/** Extracts the Azure AD object identifier (oid) claim from a decoded JWT payload. */
export function extractTokenOid(payload: Record<string, unknown> | null): string | undefined {
  if (payload === null) return undefined;
  const raw = payload.oid;
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readCookieRows(dbPath: string): ReadonlyArray<CookieRow> {
  const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "teamdust-cookies-"));
  const tmpDbPath = NodePath.join(tmpDir, "Cookies");
  try {
    NodeFS.copyFileSync(dbPath, tmpDbPath);
    for (const suffix of ["-wal", "-shm"]) {
      const sidecar = `${dbPath}${suffix}`;
      if (NodeFS.existsSync(sidecar)) {
        NodeFS.copyFileSync(sidecar, `${tmpDbPath}${suffix}`);
      }
    }
    const db = new DatabaseSync(tmpDbPath, { readOnly: true });
    try {
      const rows = db
        .prepare(
          `SELECT host_key, name, encrypted_value
           FROM cookies
           WHERE (host_key LIKE '%teams%' OR host_key LIKE '%skype%')
             AND (name = 'authtoken' OR name = 'skypetoken_asm')
           ORDER BY expires_utc DESC`,
        )
        .all() as Array<Record<string, unknown>>;
      return rows.map((row) => ({
        host_key: String(row.host_key ?? ""),
        name: String(row.name ?? ""),
        encrypted_value:
          row.encrypted_value instanceof Uint8Array
            ? new Uint8Array(row.encrypted_value)
            : new Uint8Array(),
      }));
    } finally {
      db.close();
    }
  } finally {
    NodeFS.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function extractTokensWithKey(
  rows: ReadonlyArray<CookieRow>,
  key: Buffer,
): { readonly tokens: ReadonlyArray<ExtractedToken>; readonly decryptFailures: number } {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const tokens: Array<ExtractedToken> = [];
  let decryptFailures = 0;

  for (const row of rows) {
    let decrypted = "";
    try {
      decrypted = decryptValue(Buffer.from(row.encrypted_value), key);
    } catch {
      decryptFailures += 1;
      continue;
    }
    const jwt = extractJwt(decrypted);
    if (jwt.length === 0) continue;
    const payload = decodeJwtPayload(jwt);
    const exp = typeof payload?.exp === "number" ? payload.exp : 0;
    if (exp < nowSeconds) continue;

    const oid = extractTokenOid(payload);
    let skypeId: string | undefined;
    if (typeof payload?.skypeid === "string" && payload.skypeid.length > 0) {
      skypeId = payload.skypeid;
    } else if (oid !== undefined) {
      skypeId = `orgid:${oid}`;
    }
    const displayName =
      typeof payload?.name === "string" && payload.name.trim().length > 0
        ? payload.name.trim()
        : undefined;

    tokens.push({
      host: row.host_key,
      name: row.name,
      token: jwt,
      ...(typeof payload?.aud === "string" ? { audience: payload.aud } : {}),
      ...(typeof payload?.upn === "string" ? { upn: payload.upn } : {}),
      ...(displayName !== undefined ? { displayName } : {}),
      ...(typeof payload?.tid === "string" ? { tenantId: payload.tid } : {}),
      ...(oid !== undefined ? { oid } : {}),
      ...(skypeId !== undefined ? { skypeId } : {}),
      expiresAt: new Date(exp * 1000).toISOString(),
    });
  }

  tokens.sort((a, b) => b.expiresAt.localeCompare(a.expiresAt));
  return { tokens, decryptFailures };
}

/** Extracts active JWT tokens from the local macOS Microsoft Teams 2 Cookies SQLite store. */
export async function extractTeamsTokens(): Promise<ReadonlyArray<ExtractedToken>> {
  if (process.platform !== "darwin") {
    throw new Error(
      "Live Teams 2 session extraction requires macOS with Microsoft Teams 2 signed in. Use --fake mode on Linux.",
    );
  }
  const dbPath = cookiesDbPath();
  if (!NodeFS.existsSync(dbPath)) {
    throw new Error("Microsoft Teams 2 cookies database was not found on this Mac.");
  }
  const nowMs = Date.now();
  const fingerprint = readCookiesFingerprint(dbPath);
  if (
    cachedTokenState !== null &&
    cachedTokenState.dbPath === dbPath &&
    cachedTokenState.fingerprint === fingerprint &&
    nowMs - cachedTokenState.cachedAtMs < TOKEN_CACHE_TTL_MS
  ) {
    const active = filterActiveTokens(cachedTokenState.tokens);
    if (active.length > 0 && active.length === cachedTokenState.tokens.length) {
      return active;
    }
  }

  const rows = readCookieRows(dbPath);
  const cachedKey = readCachedDecryptionKey();
  if (cachedKey !== null) {
    const outcome = extractTokensWithKey(rows, cachedKey);
    if (outcome.tokens.length > 0 || outcome.decryptFailures === 0) {
      cachedTokenState = {
        dbPath,
        fingerprint,
        cachedAtMs: nowMs,
        tokens: outcome.tokens,
      };
      return filterActiveTokens(outcome.tokens);
    }
  }
  const safeStorageKey = await getSafeStorageKey();
  const decryptionKey = deriveDecryptionKey(safeStorageKey);
  const outcome = extractTokensWithKey(rows, decryptionKey);
  writeCachedDecryptionKey(decryptionKey);
  cachedTokenState = {
    dbPath,
    fingerprint,
    cachedAtMs: nowMs,
    tokens: outcome.tokens,
  };
  return filterActiveTokens(outcome.tokens);
}

/** Discovers signed-in Teams accounts from local authtoken cookies. */
export async function discoverTeamsAccounts(): Promise<ReadonlyArray<DiscoveredAccount>> {
  const seen = new Set<string>();
  const accounts: Array<DiscoveredAccount> = [];
  const tokens = await extractTeamsTokens();
  for (const token of tokens) {
    if (token.name !== "authtoken" || !token.tenantId) continue;
    const key = `${token.tenantId}\x1f${token.upn ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    accounts.push({
      tenantId: token.tenantId,
      upn: token.upn ?? token.tenantId,
      ...(token.displayName !== undefined ? { displayName: token.displayName } : {}),
      skypeId: token.skypeId ?? "",
    });
  }
  return accounts;
}

/** Returns the freshest authtoken strictly matching the requested tenant id. */
export async function getAuthTokenForTenant(tenantId: string): Promise<ExtractedToken | null> {
  const targetTenantId = tenantId.trim();
  if (targetTenantId.length === 0) {
    throw new Error("getAuthTokenForTenant requires a non-empty tenantId.");
  }
  const tokens = await extractTeamsTokens();
  return (
    tokens.find((token) => token.name === "authtoken" && token.tenantId === targetTenantId) ?? null
  );
}

function collectFiles(dirPath: string): ReadonlyArray<string> {
  const found: Array<string> = [];
  for (const entry of NodeFS.readdirSync(dirPath, { withFileTypes: true })) {
    const entryPath = NodePath.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      found.push(...collectFiles(entryPath));
    } else if (entry.isFile()) {
      found.push(entryPath);
    }
  }
  return found;
}

function extractJsonObject(bytes: Buffer, start: number): Buffer | null {
  if (bytes[start] !== 123) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < bytes.length; index += 1) {
    const byte = bytes[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (byte === 92) {
        escaped = true;
      } else if (byte === 34) {
        inString = false;
      }
      continue;
    }
    if (byte === 34) {
      inString = true;
    } else if (byte === 123) {
      depth += 1;
    } else if (byte === 125) {
      depth -= 1;
      if (depth === 0) return bytes.subarray(start, index + 1);
    }
  }
  return null;
}

function parseCachedPresenceEntry(bytes: Buffer): CachedPresenceEntry | null {
  const markerIndex = bytes.indexOf(CDL_WORKER_PREFIX);
  if (markerIndex < 0) return null;
  const jsonStart = bytes.indexOf("{", markerIndex + CDL_WORKER_PREFIX.length);
  if (jsonStart < 0) return null;
  const jsonBytes = extractJsonObject(bytes, jsonStart);
  if (jsonBytes === null) return null;
  try {
    const envelope = JSON.parse(jsonBytes.toString("utf8")) as {
      presence?: {
        mri?: string;
        presence?: { availability?: string; activity?: string };
      };
    };
    const mri = envelope.presence?.mri?.trim();
    const availability = envelope.presence?.presence?.availability?.trim() ?? "PresenceUnknown";
    const activity = envelope.presence?.presence?.activity?.trim() ?? availability;
    if (!mri) return null;
    return { mri, availability, activity };
  } catch {
    return null;
  }
}

/** Scans the local Teams 2 Service Worker CDL cache for recently seen user presence. */
export function scanLocalTeamsPresence(
  userMris: ReadonlyArray<string>,
): ReadonlyArray<CachedPresenceEntry> {
  if (process.platform !== "darwin") return [];
  const now = Date.now();
  let entries: ReadonlyArray<CachedPresenceEntry>;
  if (cachedPresenceState !== null && cachedPresenceState.expiresAt > now) {
    entries = cachedPresenceState.entries;
  } else {
    const cachePath = serviceWorkerCachePath();
    if (!NodeFS.existsSync(cachePath)) {
      entries = [];
    } else {
      const byMri = new Map<string, CachedPresenceEntry>();
      for (const filePath of collectFiles(cachePath)) {
        try {
          const entry = parseCachedPresenceEntry(NodeFS.readFileSync(filePath));
          if (entry !== null) byMri.set(entry.mri.toLowerCase(), entry);
        } catch {}
      }
      entries = [...byMri.values()];
    }
    cachedPresenceState = { entries, expiresAt: now + PRESENCE_CACHE_TTL_MS };
  }

  if (userMris.length === 0) return entries;
  const map = new Map(entries.map((entry) => [entry.mri.toLowerCase(), entry]));
  return userMris
    .map((mri) => map.get(mri.trim().toLowerCase()))
    .filter((entry): entry is CachedPresenceEntry => entry !== undefined);
}
