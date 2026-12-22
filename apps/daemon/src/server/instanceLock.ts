// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

const PREVIOUS_DAEMON_EXIT_TIMEOUT_MS = 60_000;
const LOCK_POLL_INTERVAL_MS = 100;

export function daemonLockPath(dataDir: string): string {
  return NodePath.join(dataDir, "daemon.lock");
}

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

/** Finds the running daemon holding the lock, ignoring a lock left behind before the last reboot. */
function findLockHolder(lockPath: string): number | null {
  try {
    const pid = Number(NodeFS.readFileSync(lockPath, "utf8").trim());
    const bootedAtMs = Date.now() - NodeOS.uptime() * 1000;
    const lockedSinceBoot = NodeFS.statSync(lockPath).mtimeMs >= bootedAtMs;
    return lockedSinceBoot && isPidAlive(pid) ? pid : null;
  } catch {
    return null;
  }
}

/** Gives a daemon that is still finishing its last sync time to exit before it is replaced. */
export async function waitForPreviousDaemonExit(dataDir: string): Promise<void> {
  const lockPath = daemonLockPath(dataDir);
  const holder = findLockHolder(lockPath);
  if (holder === null) return;
  process.stderr.write(
    `[airdustd] waiting for the previous daemon (pid ${String(holder)}) to exit\n`,
  );
  const deadline = performance.now() + PREVIOUS_DAEMON_EXIT_TIMEOUT_MS;
  while (findLockHolder(lockPath) !== null && performance.now() < deadline) {
    await NodeTimersPromises.setTimeout(LOCK_POLL_INTERVAL_MS);
  }
}

/** Claims the data directory for this process; must run before the store inside it is opened. */
export function acquireDaemonInstanceLock(lockPath: string): void {
  if (tryCreateLockFile(lockPath)) {
    return;
  }
  const holder = findLockHolder(lockPath);
  if (holder !== null) {
    throw new Error(`Another airdustd instance (pid ${String(holder)}) is already running`);
  }
  NodeFS.rmSync(lockPath, { force: true });
  if (!tryCreateLockFile(lockPath)) {
    throw new Error("Another airdustd instance acquired the lock concurrently");
  }
}
