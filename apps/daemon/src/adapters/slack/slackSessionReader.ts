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
import { extractSlackLocalStorageData } from "./slackLocalStorage.ts";

export { type SlackWorkspaceSession };

type SlackInstallFlavor = "dmg" | "app-store";

interface SecurityExecResult {
  readonly stdout: string;
  readonly error: NodeChildProcess.ExecFileException | null;
}

type KeychainReadResult =
  | { readonly ok: true; readonly password: Buffer }
  | { readonly ok: false; readonly reason: "not_found" | "denied" };

const SLACK_SAFE_STORAGE_SERVICE = "Slack Safe Storage";
const KEYCHAIN_DENIED_ERROR =
  "Keychain access was not granted. Click Allow when macOS prompts for Slack.";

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
      "com.tinyspeck.slackmacgap",
      "Data",
      "Library",
      "Application Support",
      "Slack",
    ),
  },
];

const XOXD_RE = /xoxd-[A-Za-z0-9%+/=_-]+/;

const memorySessions = new Map<string, SlackWorkspaceSession>();
let slackUnlocked = false;

/** Injectable dependencies for testing Slack Desktop local unlock without macOS Keychain. */
export interface SlackSessionReaderDeps {
  readonly slackRoot?: string | undefined;
  readonly readSafeStoragePassword?: (() => Promise<Buffer>) | undefined;
  readonly apiDeps?: SlackApiDeps | undefined;
}

function resolveSlackInstall(
  slackRoot?: string,
): { readonly flavor: SlackInstallFlavor; readonly root: string } | undefined {
  if (slackRoot !== undefined) {
    return NodeFS.existsSync(slackRoot) ? { flavor: "dmg", root: slackRoot } : undefined;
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
      (error, stdout) => {
        resolve({ error, stdout });
      },
    );
  });
}

function isKeychainItemNotFound(result: SecurityExecResult): boolean {
  return result.error?.code === 44;
}

async function readSlackSafeStorageKeychain(
  flavor: SlackInstallFlavor,
): Promise<KeychainReadResult> {
  for (const account of SLACK_KEYCHAIN_ACCOUNTS[flavor]) {
    const result = await execMacSecurity([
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
      return { ok: false, error: KEYCHAIN_DENIED_ERROR };
    }
  }
  const result = await readSlackSafeStorageKeychain(flavor);
  if (result.ok) return result;
  if (result.reason === "not_found") {
    return {
      ok: false,
      error:
        "Slack Safe Storage entry was not found in macOS Keychain. Open Slack Desktop and sign in first.",
    };
  }
  return { ok: false, error: KEYCHAIN_DENIED_ERROR };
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

function resolveSlackCookiePaths(installRoot: string): ReadonlyArray<string> {
  const candidates = [
    NodePath.join(installRoot, "Network", "Cookies"),
    NodePath.join(installRoot, "Cookies"),
  ];
  return candidates.filter((p) => NodeFS.existsSync(p));
}

function extractSlackDCookies(installRoot: string, aesKey: Buffer): ReadonlyArray<string> {
  const cookies = new Set<string>();
  for (const cookiesPath of resolveSlackCookiePaths(installRoot)) {
    for (const enc of readSlackEncryptedDCookies(cookiesPath)) {
      try {
        const plain = decryptChromiumCookieValue(Buffer.from(enc), aesKey);
        const match = XOXD_RE.exec(plain);
        if (match?.[0] !== undefined) cookies.add(match[0]);
      } catch {
        continue;
      }
    }
  }
  return [...cookies];
}

function attachEnterpriseHints(
  session: SlackWorkspaceSession,
  enterpriseTeamHints: ReadonlyMap<string, ReadonlyArray<string>>,
): SlackWorkspaceSession {
  const enterpriseId =
    session.enterpriseId ?? (session.teamId.startsWith("E") ? session.teamId : undefined);
  if (enterpriseId === undefined) return session;
  const hints = enterpriseTeamHints.get(enterpriseId);
  if (hints === undefined || hints.length === 0) return session;
  return { ...session, enterpriseTeamIds: hints };
}

async function validateOneToken(
  token: string,
  dCookies: ReadonlyArray<string>,
  apiDeps?: SlackApiDeps,
): Promise<SlackWorkspaceSession | undefined> {
  for (const dCookie of dCookies) {
    const session = await slackAuthTest(token, dCookie, apiDeps);
    if (session !== undefined) return session;
  }
  return undefined;
}

async function validateSlackCandidates(args: {
  readonly candidates: ReadonlyArray<string>;
  readonly dCookies: ReadonlyArray<string>;
  readonly enterpriseTeamHints: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly apiDeps?: SlackApiDeps | undefined;
}): Promise<ReadonlyArray<SlackWorkspaceSession>> {
  const validated: Array<SlackWorkspaceSession> = [];
  const seen = new Set<string>();
  for (const token of args.candidates) {
    const session = await validateOneToken(token, args.dCookies, args.apiDeps);
    if (session !== undefined && !seen.has(session.accountId)) {
      seen.add(session.accountId);
      validated.push(attachEnterpriseHints(session, args.enterpriseTeamHints));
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
  if (process.platform !== "darwin" && deps?.readSafeStoragePassword === undefined) {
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
  let dCookies: ReadonlyArray<string> = [];
  try {
    dCookies = extractSlackDCookies(install.root, aesKey);
  } finally {
    aesKey.fill(0);
  }
  if (dCookies.length === 0) {
    return {
      ok: false,
      workspaces: [],
      error: "Could not decrypt Slack session cookie. Open Slack Desktop and sign in first.",
    };
  }
  const localData = extractSlackLocalStorageData(install.root);
  const validated = await validateSlackCandidates({
    candidates: localData.tokens,
    dCookies,
    enterpriseTeamHints: localData.enterpriseTeamHints,
    apiDeps: deps?.apiDeps,
  });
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
