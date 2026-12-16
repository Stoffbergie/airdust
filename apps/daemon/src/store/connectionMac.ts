// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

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

function readKeychainMacKey(): string | undefined {
  if (process.platform !== "darwin") {
    return undefined;
  }
  const loginKeychain = NodePath.join(
    NodeOS.homedir(),
    "Library",
    "Keychains",
    "login.keychain-db",
  );
  if (!NodeFS.existsSync(loginKeychain)) {
    return undefined;
  }
  try {
    const out = NodeChildProcess.execFileSync(
      "/usr/bin/security",
      [
        "find-generic-password",
        "-s",
        "dev.stoff.airdust.mac",
        "-a",
        "airdustd",
        "-w",
        loginKeychain,
      ],
      { encoding: "utf8", timeout: 2500, stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    return out.length >= 32 ? out : undefined;
  } catch {
    return undefined;
  }
}

/** Loads a Keychain-backed or `0600` file-backed 32-byte MAC key for `StoreDb`. */
export function loadOrCreateMacSecret(dataDir: string, mode: "live" | "local-fixtures"): string {
  if (mode === "live") {
    const kc = readKeychainMacKey();
    if (kc !== undefined) {
      return kc;
    }
  }
  const keyPath = NodePath.join(
    dataDir,
    mode === "local-fixtures" ? "fixtures-mac.key" : "mac.key",
  );
  if (NodeFS.existsSync(keyPath)) {
    const existing = NodeFS.readFileSync(keyPath, "utf8").trim();
    if (existing.length >= 32) {
      NodeFS.chmodSync(keyPath, 0o600);
      return existing;
    }
  }
  const generated = NodeCrypto.randomBytes(32).toString("hex");
  NodeFS.writeFileSync(keyPath, generated, { mode: 0o600 });
  NodeFS.chmodSync(keyPath, 0o600);
  return generated;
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
