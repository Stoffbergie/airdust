// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { AgentKeyProblem } from "@airdust/contracts";
import { defaultDataDir } from "@airdust/shared/app/dataDir";

const KEYCHAIN_SERVICE = "dev.stoff.airdust.mac";
const DEFAULT_KEYCHAIN_ACCOUNT = "airdustd";
const ERR_SEC_ITEM_NOT_FOUND = 44;
const KEYCHAIN_PROMPT_TIMEOUT_MS = 45_000;
const MIGRATED_SENTINEL = "mac.keychain-migrated";

/** Complete authorization fields bound by the connection HMAC. */
export interface ConnectionMacRecord {
  readonly id: string;
  readonly tokenHash: string;
  readonly accountIdsJson: string;
  readonly groupsJson: string;
  readonly sendPolicy: string;
  readonly revoked: number;
  readonly authGeneration: number;
}

/** Result of reading the Airdust MAC secret from macOS Keychain. */
export type KeychainLookupResult =
  | { readonly status: "found"; readonly secret: string }
  | { readonly status: "not_found" }
  | { readonly status: "unavailable" }
  | { readonly status: "error"; readonly message: string };

/** Injectable Keychain backend for deterministic testing of MAC key lifecycle. */
export interface MacKeychainAdapter {
  readonly read: (accountName: string) => KeychainLookupResult;
  readonly write: (accountName: string, secret: string) => void;
}

/** The key that signs agent connections, or why there is none. */
export type MacKeyState = { readonly secret: string } | { readonly problem: AgentKeyProblem };

/** Where the key belongs, and whether connections exist that only the old key can verify. */
export interface MacKeyOptions {
  readonly dataDir: string;
  readonly mode: "live" | "local-fixtures";
  readonly hasConnections: boolean;
  readonly keychain?: MacKeychainAdapter | undefined;
  /** What the Keychain already answered, so that macOS does not have to ask twice. */
  readonly lookup?: KeychainLookupResult | undefined;
}

/** Hashes a raw bearer token with SHA-256 before storage or lookup. */
export function hashBearerToken(rawToken: string): string {
  return NodeCrypto.createHash("sha256").update(rawToken).digest("hex");
}

/** Serializes the full authorization record deterministically for HMAC signing. */
export function serializeMacRecord(rec: ConnectionMacRecord): string {
  return JSON.stringify([
    rec.id,
    rec.tokenHash,
    rec.accountIdsJson,
    rec.groupsJson,
    rec.sendPolicy,
    rec.revoked,
    rec.authGeneration,
  ]);
}

/** Derives a data-dir-scoped Keychain account name, keeping `airdustd` for the default dir. */
export function resolveKeychainAccountName(dataDir: string): string {
  const defaultDir = defaultDataDir({
    platform: process.platform,
    homeDir: NodeOS.homedir(),
  });
  const resolvedTarget = NodePath.resolve(dataDir);
  if (resolvedTarget === NodePath.resolve(defaultDir)) {
    return DEFAULT_KEYCHAIN_ACCOUNT;
  }
  const suffix = NodeCrypto.createHash("sha256").update(resolvedTarget).digest("hex").slice(0, 16);
  return `${DEFAULT_KEYCHAIN_ACCOUNT}-${suffix}`;
}

function resolveLoginKeychainPath(): string | undefined {
  if (process.platform !== "darwin") {
    return undefined;
  }
  const loginKeychain = NodePath.join(
    NodeOS.homedir(),
    "Library",
    "Keychains",
    "login.keychain-db",
  );
  return NodeFS.existsSync(loginKeychain) ? loginKeychain : undefined;
}

function findMacKeyArgs(accountName: string, loginKeychain: string): Array<string> {
  return ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", accountName, "-w", loginKeychain];
}

function readSystemKeychainMacKey(accountName: string): KeychainLookupResult {
  const loginKeychain = resolveLoginKeychainPath();
  if (loginKeychain === undefined) {
    return { status: "unavailable" };
  }
  const res = NodeChildProcess.spawnSync(
    "/usr/bin/security",
    findMacKeyArgs(accountName, loginKeychain),
    { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "pipe"] },
  );
  if (res.error !== undefined) {
    return { status: "error", message: res.error.message };
  }
  return parseKeychainAnswer(res);
}

type KeychainAnswer = Pick<
  NodeChildProcess.SpawnSyncReturns<string>,
  "status" | "stdout" | "stderr"
>;

function parseKeychainAnswer(answer: KeychainAnswer): KeychainLookupResult {
  if (answer.status === ERR_SEC_ITEM_NOT_FOUND) return { status: "not_found" };
  if (answer.status !== 0) {
    const detail = answer.stderr.trim() || `security exited with status ${String(answer.status)}`;
    return { status: "error", message: detail };
  }
  const secret = answer.stdout.trim();
  if (secret.length < 32) {
    return { status: "not_found" };
  }
  return { status: "found", secret };
}

function quoteSecurityArg(value: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error("Invalid control character in Keychain argument");
  }
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function writeSystemKeychainMacKey(accountName: string, secret: string): void {
  const loginKeychain = resolveLoginKeychainPath();
  if (loginKeychain === undefined) {
    throw new Error("macOS login Keychain is unavailable");
  }
  if (!/^[a-fA-F0-9]{32,}$/.test(secret)) {
    throw new Error("Refusing to write non-hex MAC secret to Keychain");
  }
  const command = [
    "add-generic-password",
    "-U",
    "-s",
    quoteSecurityArg(KEYCHAIN_SERVICE),
    "-a",
    quoteSecurityArg(accountName),
    "-w",
    quoteSecurityArg(secret),
    "-T",
    "/usr/bin/security",
    quoteSecurityArg(loginKeychain),
  ].join(" ");
  const res = NodeChildProcess.spawnSync("/usr/bin/security", ["-i"], {
    input: `${command}\n`,
    encoding: "utf8",
    timeout: 5000,
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (res.error !== undefined) {
    throw new Error(`Failed writing MAC secret to Keychain: ${res.error.message}`);
  }
  if (res.status !== 0) {
    const detail = (res.stderr || "").trim() || `exit ${String(res.status)}`;
    throw new Error(`Failed writing MAC secret to Keychain: ${detail}`);
  }
}

const DEFAULT_KEYCHAIN_ADAPTER: MacKeychainAdapter = {
  read: readSystemKeychainMacKey,
  write: writeSystemKeychainMacKey,
};

function readValidFileKey(keyPath: string): string | undefined {
  if (!NodeFS.existsSync(keyPath)) {
    return undefined;
  }
  const existing = NodeFS.readFileSync(keyPath, "utf8").trim();
  if (existing.length < 32) {
    return undefined;
  }
  NodeFS.chmodSync(keyPath, 0o600);
  return existing;
}

function loadOrCreateFileKey(keyPath: string): string {
  const existing = readValidFileKey(keyPath);
  if (existing !== undefined) {
    return existing;
  }
  const generated = NodeCrypto.randomBytes(32).toString("hex");
  NodeFS.writeFileSync(keyPath, generated, { mode: 0o600 });
  NodeFS.chmodSync(keyPath, 0o600);
  return generated;
}

function persistKeychainSentinel(sentinelPath: string, legacyKeyPath: string): void {
  NodeFS.writeFileSync(sentinelPath, "1\n", { mode: 0o600 });
  NodeFS.chmodSync(sentinelPath, 0o600);
  if (NodeFS.existsSync(legacyKeyPath)) {
    NodeFS.rmSync(legacyKeyPath, { force: true });
  }
}

function reconcileFoundKeychainSecret(
  secret: string,
  keyPath: string,
  sentinelPath: string,
): MacKeyState {
  if (NodeFS.existsSync(keyPath)) {
    const fileKey = NodeFS.readFileSync(keyPath, "utf8").trim();
    if (fileKey.length > 0 && fileKey !== secret) {
      return { problem: "conflict" };
    }
  }
  persistKeychainSentinel(sentinelPath, keyPath);
  return { secret };
}

interface MissingKeychainItem {
  readonly accountName: string;
  readonly keyPath: string;
  readonly sentinelPath: string;
  readonly hasConnections: boolean;
  readonly adapter: MacKeychainAdapter;
}

function resolveCandidateSecret(item: MissingKeychainItem): string | undefined {
  const fileKey = readValidFileKey(item.keyPath);
  if (fileKey !== undefined) {
    return fileKey;
  }
  if (!item.hasConnections) return NodeCrypto.randomBytes(32).toString("hex");
  if (item.accountName === DEFAULT_KEYCHAIN_ACCOUNT) return undefined;
  const legacy = item.adapter.read(DEFAULT_KEYCHAIN_ACCOUNT);
  if (legacy.status === "error") {
    throw new Error(`macOS Keychain error reading legacy Airdust MAC key: ${legacy.message}`);
  }
  return legacy.status === "found" ? legacy.secret : undefined;
}

function migrateOrCreateKeychainSecret(item: MissingKeychainItem): MacKeyState {
  const candidate = resolveCandidateSecret(item);
  return candidate === undefined ? { problem: "missing" } : storeKeychainSecret(item, candidate);
}

function storeKeychainSecret(
  item: Pick<MissingKeychainItem, "accountName" | "keyPath" | "sentinelPath" | "adapter">,
  secret: string,
): MacKeyState {
  item.adapter.write(item.accountName, secret);
  const verified = item.adapter.read(item.accountName);
  if (verified.status !== "found" || verified.secret !== secret) {
    const detail = verified.status === "error" ? verified.message : verified.status;
    throw new Error(`Keychain MAC secret readback verification failed (${detail})`);
  }
  persistKeychainSentinel(item.sentinelPath, item.keyPath);
  return { secret };
}

function loadOrCreateMacKey(options: MacKeyOptions): MacKeyState {
  const { dataDir, hasConnections } = options;
  const adapter = options.keychain ?? DEFAULT_KEYCHAIN_ADAPTER;
  if (options.mode === "local-fixtures") {
    return { secret: loadOrCreateFileKey(NodePath.join(dataDir, "fixtures-mac.key")) };
  }
  const keyPath = NodePath.join(dataDir, "mac.key");
  const sentinelPath = NodePath.join(dataDir, MIGRATED_SENTINEL);
  const alreadyMigrated = NodeFS.existsSync(sentinelPath);
  const accountName = resolveKeychainAccountName(dataDir);
  const lookup = options.lookup ?? adapter.read(accountName);

  if (lookup.status === "found") {
    return reconcileFoundKeychainSecret(lookup.secret, keyPath, sentinelPath);
  }
  if (lookup.status === "error") {
    throw new Error(`macOS Keychain error loading Airdust MAC key: ${lookup.message}`);
  }
  if (lookup.status === "not_found") {
    if (alreadyMigrated && hasConnections) return { problem: "missing" };
    return migrateOrCreateKeychainSecret({
      accountName,
      keyPath,
      sentinelPath,
      hasConnections,
      adapter,
    });
  }
  if (alreadyMigrated || (hasConnections && readValidFileKey(keyPath) === undefined)) {
    throw new Error("macOS Keychain is unavailable and may hold the Airdust MAC key");
  }
  return { secret: loadOrCreateFileKey(keyPath) };
}

/**
 * Loads the key that signs agent connections, from the Keychain on a Mac and from a `0600` file
 * elsewhere. Never throws, so mail opens without the key, and never makes a new key while
 * connections exist that were signed with an old one.
 */
export function loadMacKey(options: MacKeyOptions): MacKeyState {
  try {
    return loadOrCreateMacKey(options);
  } catch (err) {
    process.stderr.write(`[airdustd] agents are paused: ${String(err)}\n`);
    return { problem: "unreadable" };
  }
}

/** Puts a fresh key where the old one was, so nothing that the old one signed is valid any more. */
export function replaceMacKey(dataDir: string): MacKeyState {
  return storeKeychainSecret(
    {
      accountName: resolveKeychainAccountName(dataDir),
      keyPath: NodePath.join(dataDir, "mac.key"),
      sentinelPath: NodePath.join(dataDir, MIGRATED_SENTINEL),
      adapter: DEFAULT_KEYCHAIN_ADAPTER,
    },
    NodeCrypto.randomBytes(32).toString("hex"),
  );
}

/** Reads the key while macOS may ask for access, without holding up the daemon. */
export async function askForMacKey(dataDir: string): Promise<KeychainLookupResult> {
  const loginKeychain = resolveLoginKeychainPath();
  if (loginKeychain === undefined) return { status: "unavailable" };
  return new Promise((resolve) => {
    const child = NodeChildProcess.execFile(
      "/usr/bin/security",
      findMacKeyArgs(resolveKeychainAccountName(dataDir), loginKeychain),
      { timeout: KEYCHAIN_PROMPT_TIMEOUT_MS },
      (_error, stdout, stderr) => {
        const status = child.killed ? null : child.exitCode;
        resolve(parseKeychainAnswer({ status, stdout, stderr }));
      },
    );
  });
}
