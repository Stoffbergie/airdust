// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

const LEGACY_DB_FILES = ["store.sqlite", "fixtures.sqlite"] as const;

function snapshotSqliteConsistent(srcPath: string, dstPath: string): void {
  const db = new DatabaseSync(srcPath, { readOnly: true, timeout: 2000 });
  try {
    db.prepare("VACUUM INTO ?").run(dstPath);
  } finally {
    db.close();
  }
  NodeFS.chmodSync(dstPath, 0o600);
}

function isTargetUnpopulated(targetDir: string): boolean {
  if (!NodeFS.existsSync(targetDir)) {
    return true;
  }
  return NodeFS.readdirSync(targetDir).length === 0;
}

function hasLegacyState(legacyDir: string): boolean {
  return (
    LEGACY_DB_FILES.some((name) => NodeFS.existsSync(NodePath.join(legacyDir, name))) ||
    NodeFS.existsSync(NodePath.join(legacyDir, "mac.key"))
  );
}

function stageLegacyFiles(legacyDir: string, stagingDir: string): void {
  for (const dbName of LEGACY_DB_FILES) {
    const srcDb = NodePath.join(legacyDir, dbName);
    if (NodeFS.existsSync(srcDb)) {
      snapshotSqliteConsistent(srcDb, NodePath.join(stagingDir, dbName));
    }
  }
  const srcKey = NodePath.join(legacyDir, "mac.key");
  if (NodeFS.existsSync(srcKey)) {
    const dstKey = NodePath.join(stagingDir, "mac.key");
    NodeFS.copyFileSync(srcKey, dstKey);
    NodeFS.chmodSync(dstKey, 0o600);
  }
}

/**
 * Atomically migrates legacy macOS `~/.airdust-dev` SQLite databases and HMAC key into
 * `~/Library/Application Support/Airdust` via read-only `VACUUM INTO` snapshots staged into a
 * sibling temporary directory and published with a single directory rename.
 */
export function migrateLegacyMacDataDir(
  targetDir: string,
  explicitOverride: string | undefined,
): void {
  if (process.platform !== "darwin" || Boolean(explicitOverride?.trim())) {
    return;
  }
  const legacyDir = NodePath.join(NodeOS.homedir(), ".airdust-dev");
  if (
    legacyDir === targetDir ||
    !NodeFS.existsSync(legacyDir) ||
    !isTargetUnpopulated(targetDir) ||
    !hasLegacyState(legacyDir)
  ) {
    return;
  }
  NodeFS.mkdirSync(NodePath.dirname(targetDir), { recursive: true });
  const stagingDir = `${targetDir}.migrating-${String(process.pid)}`;
  NodeFS.rmSync(stagingDir, { recursive: true, force: true });
  NodeFS.mkdirSync(stagingDir, { recursive: true, mode: 0o700 });
  try {
    stageLegacyFiles(legacyDir, stagingDir);
    if (NodeFS.existsSync(targetDir)) {
      NodeFS.rmdirSync(targetDir);
    }
    NodeFS.renameSync(stagingDir, targetDir);
    NodeFS.chmodSync(targetDir, 0o700);
  } catch (err) {
    NodeFS.rmSync(stagingDir, { recursive: true, force: true });
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to migrate legacy Airdust state from ${legacyDir}: ${reason}`, {
      cause: err,
    });
  }
}
