// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";

import {
  type ChromiumCookieKeys,
  clearChromiumCookieKeys,
  deriveChromiumCookieKeys,
} from "../../../mac/chromiumCookies.ts";
import type { ChatProblemKind } from "../../chat/sync/chatProblem.ts";
import {
  extractSharePointSignIns,
  findSignInOwner,
  type SharePointOwner,
  type SharePointSignIn,
} from "./sharePointSignIn.ts";
import { isTeamsAppRunningOnMac, readTeamsSafeStorageKeychain } from "./teamsApp.ts";
import { DEFAULT_TEAMS_COOKIES, readCookieRowsFromDisk } from "./teamsCookies.ts";
import {
  type ChromiumCookieRow,
  type DiscoveredTeamsAccount,
  type ExtractedTeamsToken,
  extractTeamsTokensFromRows,
  formatTeamsAccountId,
} from "./tokenCrypto.ts";
import { isSignInWithdrawn } from "./withdrawnSignIns.ts";

export { type DiscoveredTeamsAccount, type ExtractedTeamsToken };

const TOKEN_CACHE_TTL_MS = 60_000;
const EMPTY_TOKEN_CACHE_TTL_MS = 5_000;

let memoryCookieKeys: ChromiumCookieKeys | null = null;
interface UnlockedCookies {
  readonly tokens: ReadonlyArray<ExtractedTeamsToken>;
  readonly signIns: ReadonlyArray<SharePointSignIn>;
  readonly decryptFailures: number;
}

const NO_COOKIES: UnlockedCookies = { tokens: [], signIns: [], decryptFailures: 0 };
let memoryTokenCache:
  | (UnlockedCookies & {
      readonly dbPath: string;
      readonly fingerprint: string;
      readonly cachedAtMs: number;
    })
  | null = null;
/** Sign-ins SharePoint refused. Once Teams has a new one, that is not among these. */
const refusedSharePointCookies = new Set<string>();

/** Dependency overrides for testing Teams local cookie decryption without macOS Keychain. */
export interface TeamsTokenStoreDeps {
  readonly cookiesPath?: string | undefined;
  readonly readSafeStoragePassword?: (() => Promise<Buffer>) | undefined;
  readonly isTeamsAppRunning?: (() => Promise<boolean>) | undefined;
  readonly nowMs?: (() => number) | undefined;
}

/** Reports whether the user has explicitly unlocked the Teams Keychain session in memory. */
export function isTeamsSessionUnlocked(): boolean {
  return memoryCookieKeys !== null;
}

/** Whether the key that was read still opens what Teams stores. */
export function doesTeamsKeyFit(): boolean {
  try {
    return memoryCookieKeys !== null && readUnlockedCookies().decryptFailures === 0;
  } catch {
    return false;
  }
}

/** Zeroes and clears the in-memory Teams decryption key and cached tokens. */
export function lockTeamsSession(): void {
  if (memoryCookieKeys !== null) {
    clearChromiumCookieKeys(memoryCookieKeys);
    memoryCookieKeys = null;
  }
  memoryTokenCache = null;
  refusedSharePointCookies.clear();
}

async function describeMissingSessionError(deps?: TeamsTokenStoreDeps): Promise<string> {
  if (await (deps?.isTeamsAppRunning ?? isTeamsAppRunningOnMac)()) {
    return "Microsoft Teams is open, but its sign-in isn't ready yet. If you just opened it, wait a moment and try again, or sign in inside Teams.";
  }
  return "No active Microsoft Teams session was found. Open Microsoft Teams and sign in first.";
}

function statFileTag(filePath: string): string {
  try {
    const st = NodeFS.statSync(filePath);
    return `${String(st.mtimeMs)}:${String(st.size)}`;
  } catch {
    return "missing";
  }
}

function readCookiesFingerprint(dbPath: string): string {
  return `${statFileTag(dbPath)}|${statFileTag(`${dbPath}-wal`)}|${statFileTag(`${dbPath}-journal`)}`;
}

function readCachedCookies(
  dbPath: string,
  fingerprint: string,
  nowMs: number,
): UnlockedCookies | undefined {
  const cache = memoryTokenCache;
  if (cache === null || cache.dbPath !== dbPath || cache.fingerprint !== fingerprint) return;
  const ageMs = nowMs - cache.cachedAtMs;
  if (ageMs < 0) return;
  if (cache.tokens.length === 0) return ageMs < EMPTY_TOKEN_CACHE_TTL_MS ? cache : undefined;
  if (ageMs >= TOKEN_CACHE_TTL_MS) return;
  const tokens = cache.tokens.filter((t) => t.expiresAtMs > nowMs);
  return tokens.length > 0 ? { ...cache, tokens } : undefined;
}

function readUnlockedCookies(deps?: TeamsTokenStoreDeps): UnlockedCookies {
  if (memoryCookieKeys === null) return NO_COOKIES;
  const dbPath = deps?.cookiesPath ?? DEFAULT_TEAMS_COOKIES;
  if (!NodeFS.existsSync(dbPath)) return NO_COOKIES;
  const nowMs = deps?.nowMs?.() ?? Date.now();
  const fingerprint = readCookiesFingerprint(dbPath);
  const cached = readCachedCookies(dbPath, fingerprint, nowMs);
  if (cached !== undefined) return cached;
  const rows = readCookieRowsFromDisk(dbPath);
  const { tokens, decryptFailures } = extractTeamsTokensFromRows(
    rows,
    memoryCookieKeys,
    Math.floor(nowMs / 1000),
  );
  const signIns = extractSharePointSignIns(rows, memoryCookieKeys);
  memoryTokenCache = { dbPath, fingerprint, cachedAtMs: nowMs, tokens, signIns, decryptFailures };
  return memoryTokenCache;
}

async function deriveTeamsKeysFromKeychain(
  deps?: TeamsTokenStoreDeps,
): Promise<ChromiumCookieKeys | undefined> {
  try {
    const safePassword = await (deps?.readSafeStoragePassword ?? readTeamsSafeStorageKeychain)();
    const cookieKeys = deriveChromiumCookieKeys(safePassword);
    safePassword.fill(0);
    return cookieKeys;
  } catch {
    return undefined;
  }
}

/** Outcome of asking macOS for the Teams 2 sign-ins. */
export interface TeamsUnlockResult {
  readonly ok: boolean;
  readonly accounts: ReadonlyArray<DiscoveredTeamsAccount>;
  readonly problem?: ChatProblemKind | undefined;
  readonly error?: string | undefined;
}

function tryDiscoverAccounts(deps?: TeamsTokenStoreDeps): ReadonlyArray<DiscoveredTeamsAccount> {
  try {
    return discoverUnlockedTeamsAccounts(deps);
  } catch {
    return [];
  }
}

/**
 * Reads the Teams 2 key from the Keychain, which may make macOS ask, and keeps the derived AES keys
 * strictly in memory (never written to disk or SQLite).
 */
export async function unlockTeamsSession(deps?: TeamsTokenStoreDeps): Promise<TeamsUnlockResult> {
  const dbPath = deps?.cookiesPath ?? DEFAULT_TEAMS_COOKIES;
  if (!NodeFS.existsSync(dbPath)) {
    return {
      ok: false,
      accounts: [],
      problem: "signed_out",
      error: "Microsoft Teams desktop profile was not found on this Mac.",
    };
  }
  if (process.platform !== "darwin" && deps?.readSafeStoragePassword === undefined) {
    return {
      ok: false,
      accounts: [],
      problem: "denied",
      error: "Live Microsoft Teams session unlock is only available on macOS.",
    };
  }
  const cookieKeys = await deriveTeamsKeysFromKeychain(deps);
  if (cookieKeys === undefined) {
    return {
      ok: false,
      accounts: [],
      problem: "denied",
      error: "Keychain access was not granted. Click Allow when macOS prompts for Teams.",
    };
  }
  const nowMs = deps?.nowMs?.() ?? Date.now();
  const fingerprint = readCookiesFingerprint(dbPath);
  let rows: ReadonlyArray<ChromiumCookieRow>;
  try {
    rows = readCookieRowsFromDisk(dbPath);
  } catch {
    clearChromiumCookieKeys(cookieKeys);
    return {
      ok: false,
      accounts: [],
      problem: "denied",
      error: "Could not read Microsoft Teams cookies. Grant Full Disk Access and try again.",
    };
  }
  const { tokens, decryptFailures } = extractTeamsTokensFromRows(
    rows,
    cookieKeys,
    Math.floor(nowMs / 1000),
  );
  lockTeamsSession();
  memoryCookieKeys = cookieKeys;
  const signIns = extractSharePointSignIns(rows, cookieKeys);
  memoryTokenCache = { dbPath, fingerprint, cachedAtMs: nowMs, tokens, signIns, decryptFailures };
  if (tokens.length === 0) {
    const error = await describeMissingSessionError(deps);
    const accounts = tryDiscoverAccounts(deps);
    if (accounts.length > 0) return { ok: true, accounts };
    return { ok: false, accounts: [], problem: "signed_out", error };
  }
  return { ok: true, accounts: discoverUnlockedTeamsAccounts(deps) };
}

/** Lists active Teams tenant accounts from the already-unlocked in-memory session. */
export function discoverUnlockedTeamsAccounts(
  deps?: TeamsTokenStoreDeps,
): ReadonlyArray<DiscoveredTeamsAccount> {
  const { tokens } = readUnlockedCookies(deps);
  const seen = new Set<string>();
  const accounts: Array<DiscoveredTeamsAccount> = [];
  for (const tok of tokens) {
    if (tok.name !== "authtoken") continue;
    const accountId = formatTeamsAccountId(tok.tenantId, tok.oid);
    if (seen.has(accountId)) continue;
    seen.add(accountId);
    const upn = tok.upn ?? tok.tenantId;
    accounts.push({
      accountId,
      tenantId: tok.tenantId,
      oid: tok.oid,
      upn,
      displayName: tok.displayName ?? upn,
      skypeId: tok.skypeId,
    });
  }
  return accounts;
}

/** Returns the freshest in-memory authtoken strictly matching both `tenantId` and `oid`. */
export function getUnlockedTeamsAuthToken(
  tenantId: string,
  oid: string,
  deps?: TeamsTokenStoreDeps,
): ExtractedTeamsToken | undefined {
  const { tokens } = readUnlockedCookies(deps);
  return tokens.find(
    (tok) =>
      tok.name === "authtoken" &&
      tok.tenantId === tenantId &&
      tok.oid === oid &&
      !isSignInWithdrawn(tok.token),
  );
}

/** Lists where the Teams app is signed in to SharePoint as this account, one host at a time. */
export function listSharePointSignIns(
  account: SharePointOwner,
  deps?: TeamsTokenStoreDeps,
): ReadonlyArray<SharePointSignIn> {
  const { accountId } = account;
  const others = discoverUnlockedTeamsAccounts(deps).filter((it) => it.accountId !== accountId);
  const accounts = [account, ...others];
  return readUnlockedCookies(deps).signIns.filter(
    (signIn) =>
      findSignInOwner(signIn, accounts) === account && !refusedSharePointCookies.has(signIn.cookie),
  );
}

/** Leaves out a sign-in SharePoint refused, until Teams has another one. */
export function forgetSharePointSignIn({ cookie }: SharePointSignIn): void {
  refusedSharePointCookies.add(cookie);
}
