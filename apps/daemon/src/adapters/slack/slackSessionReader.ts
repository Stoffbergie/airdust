// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { decryptChromiumCookieValue, deriveChromiumAesKey } from "../teams/tokenCrypto.ts";
import {
  clearSlackApiCaches,
  type SlackApiDeps,
  slackAuthTest,
  type SlackWorkspaceSession,
} from "./slackApi.ts";

export { type SlackWorkspaceSession };

type SlackInstallFlavor = "dmg" | "app-store";

interface SecurityExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly error: NodeChildProcess.ExecFileException | null;
}

type SecurityExecFn = (args: ReadonlyArray<string>) => Promise<SecurityExecResult>;

type KeychainReadResult =
  | { readonly ok: true; readonly password: Buffer }
  | { readonly ok: false; readonly reason: "not_found" | "denied" };

const APP_STORE_CONTAINER_ID = "com.tinyspeck.slackmacgap";
const SLACK_SAFE_STORAGE_SERVICE = "Slack Safe Storage";

const SLACK_KEYCHAIN_ACCOUNTS: Record<SlackInstallFlavor, ReadonlyArray<string>> = {
  "app-store": ["Slack App Store Key", "Slack", "Slack Key"],
  dmg: ["Slack", "Slack Key", "Slack App Store Key"],
};

const SLACK_PATHS: ReadonlyArray<{ readonly flavor: SlackInstallFlavor; readonly root: string }> = [
  {
    flavor: "dmg",
    root: NodePath.join(NodeOS.homedir(), "Library", "Application Support", "Slack"),
  },
  {
    flavor: "app-store",
    root: NodePath.join(
      NodeOS.homedir(),
      "Library",
      "Containers",
      APP_STORE_CONTAINER_ID,
      "Data",
      "Library",
      "Application Support",
      "Slack",
    ),
  },
];

const XOXC_RE = /xoxc-[0-9]+-[0-9]+-[0-9]+-[a-f0-9]+/gi;
const XOXD_RE = /xoxd-[A-Za-z0-9%+/=_-]+/;

const memorySessions = new Map<string, SlackWorkspaceSession>();
let slackUnlocked = false;

/** Injectable dependencies for testing Slack Desktop local unlock without macOS Keychain. */
export interface SlackSessionReaderDeps {
  readonly slackRoot?: string | undefined;
  readonly readSafeStoragePassword?: (() => Promise<Buffer>) | undefined;
  readonly execSecurity?: SecurityExecFn | undefined;
  readonly apiDeps?: SlackApiDeps | undefined;
}

function resolveSlackInstall(
  slackRoot?: string,
): { readonly flavor: SlackInstallFlavor; readonly root: string } | undefined {
  if (slackRoot !== undefined) {
    if (!NodeFS.existsSync(slackRoot)) return undefined;
    const flavor: SlackInstallFlavor = slackRoot.includes(APP_STORE_CONTAINER_ID)
      ? "app-store"
      : "dmg";
    return { flavor, root: slackRoot };
  }
  return SLACK_PATHS.find((c) => NodeFS.existsSync(c.root));
}

/** Checks whether a macOS Slack Desktop profile exists on disk without reading the Keychain. */
export function detectSlackInstallFlavor(slackRoot?: string): SlackInstallFlavor | undefined {
  return resolveSlackInstall(slackRoot)?.flavor;
}

/** Reports whether the user has explicitly unlocked Slack Desktop sessions in memory. */
export function isSlackSessionUnlocked(): boolean {
  return slackUnlocked && memorySessions.size > 0;
}

/** Clears all memory-only Slack workspace tokens and cached API lookups. */
export function lockSlackSession(): void {
  memorySessions.clear();
  slackUnlocked = false;
  clearSlackApiCaches();
}

/** Lists validated, memory-only Slack workspace sessions. */
export function listUnlockedSlackSessions(): ReadonlyArray<SlackWorkspaceSession> {
  return [...memorySessions.values()];
}

/** Returns the memory-only Slack session strictly matching `accountId` (`slack:<team>:<user>`). */
export function getUnlockedSlackSession(accountId: string): SlackWorkspaceSession | undefined {
  return memorySessions.get(accountId);
}

function execMacSecurity(args: ReadonlyArray<string>): Promise<SecurityExecResult> {
  return new Promise<SecurityExecResult>((resolve) => {
    NodeChildProcess.execFile(
      "/usr/bin/security",
      [...args],
      { encoding: "utf8", timeout: 30_000 },
      (error, stdout, stderr) => {
        resolve({ error, stdout, stderr });
      },
    );
  });
}

function isKeychainItemNotFound(result: SecurityExecResult): boolean {
  if (result.error === null) return false;
  return (
    result.error.code === 44 ||
    result.error.code === "44" ||
    result.stderr.toLowerCase().includes("could not be found")
  );
}

async function readSlackSafeStorageKeychain(
  flavor: SlackInstallFlavor,
  execSecurity: SecurityExecFn = execMacSecurity,
): Promise<KeychainReadResult> {
  for (const account of SLACK_KEYCHAIN_ACCOUNTS[flavor]) {
    const result = await execSecurity([
      "find-generic-password",
      "-w",
      "-s",
      SLACK_SAFE_STORAGE_SERVICE,
      "-a",
      account,
    ]);
    if (result.error === null) {
      return { ok: true, password: Buffer.from(result.stdout.trimEnd(), "utf8") };
    }
    if (!isKeychainItemNotFound(result)) {
      return { ok: false, reason: "denied" };
    }
  }
  return { ok: false, reason: "not_found" };
}

async function loadSlackSafeStoragePassword(
  flavor: SlackInstallFlavor,
  deps?: SlackSessionReaderDeps,
): Promise<
  { readonly ok: true; readonly password: Buffer } | { readonly ok: false; readonly error: string }
> {
  if (deps?.readSafeStoragePassword !== undefined) {
    try {
      return { ok: true, password: await deps.readSafeStoragePassword() };
    } catch {
      return {
        ok: false,
        error: "Keychain access was not granted. Click Allow when macOS prompts for Slack.",
      };
    }
  }
  const result = await readSlackSafeStorageKeychain(flavor, deps?.execSecurity);
  if (result.ok) return result;
  return {
    ok: false,
    error:
      result.reason === "not_found"
        ? "Slack Safe Storage entry was not found in macOS Keychain. Open Slack Desktop and sign in first."
        : "Keychain access was not granted. Click Allow when macOS prompts for Slack.",
  };
}

function copySidecarIfPresent(src: string, dst: string): void {
  if (NodeFS.existsSync(src)) NodeFS.copyFileSync(src, dst);
}

function querySlackCookieValues(dbPath: string, readOnly: boolean): ReadonlyArray<Uint8Array> {
  const db = new DatabaseSync(dbPath, { ...(readOnly ? { readOnly: true } : {}), timeout: 4_000 });
  try {
    const rows = db
      .prepare(
        `SELECT encrypted_value FROM cookies
         WHERE host_key LIKE '%slack.com%' AND name = 'd'
         ORDER BY expires_utc DESC`,
      )
      .all() as Array<Record<string, unknown>>;
    const out: Array<Uint8Array> = [];
    for (const r of rows) {
      if (r["encrypted_value"] instanceof Uint8Array) {
        out.push(new Uint8Array(r["encrypted_value"]));
      }
    }
    return out;
  } finally {
    db.close();
  }
}

function readSlackEncryptedDCookies(cookiesPath: string): ReadonlyArray<Uint8Array> {
  try {
    return querySlackCookieValues(cookiesPath, true);
  } catch {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "airdust-slack-cookies-"));
    try {
      NodeFS.chmodSync(tmpDir, 0o700);
      const snap = NodePath.join(tmpDir, "Cookies");
      NodeFS.copyFileSync(cookiesPath, snap);
      copySidecarIfPresent(`${cookiesPath}-wal`, `${snap}-wal`);
      copySidecarIfPresent(`${cookiesPath}-journal`, `${snap}-journal`);
      return querySlackCookieValues(snap, false);
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}

function extractSlackDCookie(cookiesPath: string, aesKey: Buffer): string | undefined {
  if (!NodeFS.existsSync(cookiesPath)) return undefined;
  for (const enc of readSlackEncryptedDCookies(cookiesPath)) {
    try {
      const plain = decryptChromiumCookieValue(Buffer.from(enc), aesKey);
      const match = XOXD_RE.exec(plain);
      if (match?.[0] !== undefined) return match[0];
    } catch {
      continue;
    }
  }
  return undefined;
}

function extractSlackXoxcTokens(leveldbDir: string): ReadonlyArray<string> {
  if (!NodeFS.existsSync(leveldbDir)) return [];
  const tokens = new Set<string>();
  for (const entry of NodeFS.readdirSync(leveldbDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith(".ldb") && !entry.name.endsWith(".log")) continue;
    try {
      const raw = NodeFS.readFileSync(NodePath.join(leveldbDir, entry.name)).toString("latin1");
      for (const match of raw.matchAll(XOXC_RE)) {
        if (match[0].length > 0) tokens.add(match[0]);
      }
    } catch {
      continue;
    }
  }
  return [...tokens];
}

async function validateSlackCandidates(
  candidates: ReadonlyArray<string>,
  dCookie: string,
  apiDeps?: SlackApiDeps,
): Promise<ReadonlyArray<SlackWorkspaceSession>> {
  const validated: Array<SlackWorkspaceSession> = [];
  const seen = new Set<string>();
  for (const token of candidates) {
    const session = await slackAuthTest(token, dCookie, apiDeps);
    if (session !== undefined && !seen.has(session.accountId)) {
      seen.add(session.accountId);
      validated.push(session);
    }
  }
  return validated;
}

/**
 * Explicitly unlocks Slack Desktop Keychain on user action, decrypts the `d` cookie and `xoxc-`
 * tokens strictly in memory, validates each workspace via `auth.test`, and zeroes the AES key.
 */
export async function unlockSlackSession(deps?: SlackSessionReaderDeps): Promise<{
  readonly ok: boolean;
  readonly workspaces: ReadonlyArray<SlackWorkspaceSession>;
  readonly error?: string | undefined;
}> {
  const install = resolveSlackInstall(deps?.slackRoot);
  if (install === undefined) {
    return { ok: false, workspaces: [], error: "Slack Desktop profile was not found on this Mac." };
  }
  const hasCustomKeychain =
    deps?.readSafeStoragePassword !== undefined || deps?.execSecurity !== undefined;
  if (process.platform !== "darwin" && !hasCustomKeychain) {
    return {
      ok: false,
      workspaces: [],
      error: "Live Slack Desktop session unlock is only available on macOS.",
    };
  }
  const passwordResult = await loadSlackSafeStoragePassword(install.flavor, deps);
  if (!passwordResult.ok) {
    return { ok: false, workspaces: [], error: passwordResult.error };
  }
  const aesKey = deriveChromiumAesKey(passwordResult.password);
  passwordResult.password.fill(0);
  let dCookie: string | undefined;
  try {
    dCookie = extractSlackDCookie(NodePath.join(install.root, "Cookies"), aesKey);
  } finally {
    aesKey.fill(0);
  }
  if (dCookie === undefined) {
    return {
      ok: false,
      workspaces: [],
      error: "Could not decrypt Slack session cookie. Open Slack Desktop and sign in first.",
    };
  }
  const candidates = extractSlackXoxcTokens(
    NodePath.join(install.root, "Local Storage", "leveldb"),
  );
  const validated = await validateSlackCandidates(candidates, dCookie, deps?.apiDeps);
  if (validated.length === 0) {
    return {
      ok: false,
      workspaces: [],
      error: "No active Slack workspaces were found. Sign in to Slack Desktop and try again.",
    };
  }
  lockSlackSession();
  for (const session of validated) memorySessions.set(session.accountId, session);
  slackUnlocked = true;
  return { ok: true, workspaces: validated };
}
