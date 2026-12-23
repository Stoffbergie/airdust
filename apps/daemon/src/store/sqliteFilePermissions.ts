// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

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
