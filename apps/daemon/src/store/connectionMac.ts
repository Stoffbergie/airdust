// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { defaultDataDir } from "@airdust/shared/dataDir";

const KEYCHAIN_SERVICE = "dev.stoff.airdust.mac";
const DEFAULT_KEYCHAIN_ACCOUNT = "airdustd";
const ERR_SEC_ITEM_NOT_FOUND = 44;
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

function readSystemKeychainMacKey(accountName: string): KeychainLookupResult {
  const loginKeychain = resolveLoginKeychainPath();
  if (loginKeychain === undefined) {
    return { status: "unavailable" };
  }
  const res = NodeChildProcess.spawnSync(
    "/usr/bin/security",
    ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", accountName, "-w", loginKeychain],
    { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "pipe"] },
  );
  if (res.error !== undefined) {
    return { status: "error", message: res.error.message };
  }
  if (res.status === ERR_SEC_ITEM_NOT_FOUND) {
    return { status: "not_found" };
  }
  if (res.status !== 0) {
    const detail = (res.stderr || "").trim() || `security exited with status ${String(res.status)}`;
    return { status: "error", message: detail };
  }
  const secret = (res.stdout || "").trim();
  if (secret.length < 32) {
    return { status: "error", message: "Keychain MAC secret is empty or truncated" };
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
): string {
  if (NodeFS.existsSync(keyPath)) {
    const fileKey = NodeFS.readFileSync(keyPath, "utf8").trim();
    if (fileKey.length > 0 && fileKey !== secret) {
      throw new Error(
        "Keychain MAC secret conflicts with unmigrated local mac.key; refusing to delete local key",
      );
    }
  }
  persistKeychainSentinel(sentinelPath, keyPath);
  return secret;
}

function resolveCandidateSecret(
  dataDir: string,
  accountName: string,
  keyPath: string,
  adapter: MacKeychainAdapter,
): string {
  const fileKey = readValidFileKey(keyPath);
  if (fileKey !== undefined) {
    return fileKey;
  }
  const hasExistingStore = NodeFS.existsSync(NodePath.join(dataDir, "store.sqlite"));
  if (accountName !== DEFAULT_KEYCHAIN_ACCOUNT && hasExistingStore) {
    const legacy = adapter.read(DEFAULT_KEYCHAIN_ACCOUNT);
    if (legacy.status === "error") {
      throw new Error(`macOS Keychain error reading legacy Airdust MAC key: ${legacy.message}`);
    }
    if (legacy.status === "found") {
      return legacy.secret;
    }
  }
  return NodeCrypto.randomBytes(32).toString("hex");
}

function migrateOrCreateKeychainSecret(args: {
  readonly dataDir: string;
  readonly accountName: string;
  readonly keyPath: string;
  readonly sentinelPath: string;
  readonly adapter: MacKeychainAdapter;
}): string {
  const candidate = resolveCandidateSecret(
    args.dataDir,
    args.accountName,
    args.keyPath,
    args.adapter,
  );
  args.adapter.write(args.accountName, candidate);
  const verified = args.adapter.read(args.accountName);
  if (verified.status !== "found" || verified.secret !== candidate) {
    const detail = verified.status === "error" ? verified.message : verified.status;
    throw new Error(`Keychain MAC secret readback verification failed (${detail})`);
  }
  persistKeychainSentinel(args.sentinelPath, args.keyPath);
  return candidate;
}

/**
 * Loads a Keychain-backed (on macOS live mode) or `0600` file-backed 32-byte MAC key for `StoreDb`.
 * Scopes the Keychain account per data directory and fails closed on Keychain lock/errors,
 * unmigrated key conflicts, or post-migration missing items.
 */
export function loadOrCreateMacSecret(
  dataDir: string,
  mode: "live" | "local-fixtures",
  keychain: MacKeychainAdapter = DEFAULT_KEYCHAIN_ADAPTER,
): string {
  if (mode === "local-fixtures") {
    return loadOrCreateFileKey(NodePath.join(dataDir, "fixtures-mac.key"));
  }
  const keyPath = NodePath.join(dataDir, "mac.key");
  const sentinelPath = NodePath.join(dataDir, MIGRATED_SENTINEL);
  const alreadyMigrated = NodeFS.existsSync(sentinelPath);
  const accountName = resolveKeychainAccountName(dataDir);
  const lookup = keychain.read(accountName);

  if (lookup.status === "found") {
    return reconcileFoundKeychainSecret(lookup.secret, keyPath, sentinelPath);
  }
  if (lookup.status === "error") {
    throw new Error(`macOS Keychain error loading Airdust MAC key: ${lookup.message}`);
  }
  if (lookup.status === "not_found") {
    if (alreadyMigrated) {
      throw new Error(
        `Airdust Keychain MAC key (${KEYCHAIN_SERVICE}/${accountName}) is missing after migration; refusing to regenerate`,
      );
    }
    return migrateOrCreateKeychainSecret({
      dataDir,
      accountName,
      keyPath,
      sentinelPath,
      adapter: keychain,
    });
  }
  if (alreadyMigrated) {
    throw new Error(
      `macOS Keychain is unavailable after Airdust MAC key migration; refusing to fall back to plaintext key`,
    );
  }
  return loadOrCreateFileKey(keyPath);
}

/** Tightens SQLite directory (`0700`) and database/WAL/SHM file (`0600`) permissions. */
export function tightenSqliteFilePermissions(dbPath: string): void {
  const dir = NodePath.dirname(dbPath);
  NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
  NodeFS.chmodSync(dir, 0o700);
  for (const suffix of ["", "-wal", "-shm"]) {
    const file = `${dbPath}${suffix}`;
    if (NodeFS.existsSync(file)) NodeFS.chmodSync(file, 0o600);
  }
}
