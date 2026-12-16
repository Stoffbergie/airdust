// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

function tryCreateLockFile(lockPath: string): boolean {
  try {
    const fd = NodeFS.openSync(lockPath, "wx", 0o600);
    try {
      NodeFS.writeSync(fd, String(process.pid));
    } finally {
      NodeFS.closeSync(fd);
    }
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") {
      throw err;
    }
    return false;
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Acquires an exclusive PID lock file before modifying shared daemon socket or token files. */
export function acquireDaemonInstanceLock(lockPath: string): void {
  if (tryCreateLockFile(lockPath)) {
    return;
  }
  const pid = Number(NodeFS.readFileSync(lockPath, "utf8").trim());
  if (isPidAlive(pid)) {
    throw new Error(`Another airdustd instance (pid ${String(pid)}) is already running`);
  }
  NodeFS.rmSync(lockPath, { force: true });
  if (!tryCreateLockFile(lockPath)) {
    throw new Error("Another airdustd instance acquired the lock concurrently");
  }
}
