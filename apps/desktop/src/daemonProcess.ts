// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalTimers:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { defaultDataDir } from "@airdust/shared/dataDir";

/** Running local `airdustd` connection details used by the main-process API proxy. */
export interface DaemonEndpoint {
  readonly port: number;
  readonly uiToken: string;
  readonly confirmToken: string;
  readonly dataDir: string;
}

interface DaemonHealth {
  readonly ok: boolean;
  readonly buildId: string;
  readonly requireHostConfirmation: boolean;
}

const DEFAULT_PORT = 4318;
const HEALTH_POLL_ATTEMPTS = 80;
const HEALTH_POLL_INTERVAL_MS = 100;
const STOP_POLL_ATTEMPTS = 30;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function readTokenFile(dataDir: string, filename: string): string | null {
  try {
    const raw = NodeFS.readFileSync(NodePath.join(dataDir, filename), "utf8").trim();
    return raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

function computeBinaryBuildId(binaryPath: string): string | null {
  try {
    if (!NodeFS.existsSync(binaryPath)) {
      return null;
    }
    const hash = NodeCrypto.createHash("sha256");
    hash.update(NodeFS.readFileSync(binaryPath));
    return hash.digest("hex").slice(0, 16);
  } catch {
    return null;
  }
}

async function fetchDaemonHealth(port: number): Promise<DaemonHealth> {
  try {
    const res = await fetch(`http://127.0.0.1:${String(port)}/api/health`);
    if (!res.ok) {
      return { ok: false, buildId: "", requireHostConfirmation: false };
    }
    const body = (await res.json()) as {
      readonly buildId?: unknown;
      readonly requireHostConfirmation?: unknown;
    };
    return {
      ok: true,
      buildId: typeof body.buildId === "string" ? body.buildId : "",
      requireHostConfirmation: body.requireHostConfirmation === true,
    };
  } catch {
    return { ok: false, buildId: "", requireHostConfirmation: false };
  }
}

/** Gracefully stops an owned local `airdustd` and waits for its socket and lock to clear. */
export async function requestAuthenticatedDaemonShutdown(
  dataDir: string,
  port: number,
  uiToken: string,
): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${String(port)}/api/shutdown`, {
      method: "POST",
      headers: { "x-airdust-ui-token": uiToken },
    });
    if (!res.ok) {
      return false;
    }
  } catch {
    return false;
  }
  const lockPath = NodePath.join(dataDir, "daemon.lock");
  for (let attempt = 0; attempt < STOP_POLL_ATTEMPTS; attempt += 1) {
    const health = await fetchDaemonHealth(port);
    if (!health.ok && !NodeFS.existsSync(lockPath)) {
      return true;
    }
    await sleep(HEALTH_POLL_INTERVAL_MS);
  }
  return false;
}

function openDaemonLogFd(dataDir: string): number | "ignore" {
  try {
    NodeFS.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const logPath = NodePath.join(dataDir, "daemon.log");
    const size = NodeFS.existsSync(logPath) ? NodeFS.statSync(logPath).size : 0;
    const flags = size > 1_048_576 ? "w" : "a";
    const fd = NodeFS.openSync(logPath, flags, 0o600);
    NodeFS.chmodSync(logPath, 0o600);
    return fd;
  } catch {
    return "ignore";
  }
}

function spawnDetachedDaemon(options: {
  readonly daemonBinaryPath: string;
  readonly calendarHelperPath: string;
  readonly dataDir: string;
  readonly port: number;
  readonly buildId: string | null;
}): void {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    AIRDUST_DATA_DIR: options.dataDir,
    AIRDUST_PORT: String(options.port),
    AIRDUST_CALENDAR_HELPER: options.calendarHelperPath,
    AIRDUST_REQUIRE_CONFIRMATION: process.platform === "darwin" ? "1" : "0",
  };
  if (options.buildId !== null) {
    env["AIRDUST_DAEMON_BUILD_ID"] = options.buildId;
  }
  const logFd = openDaemonLogFd(options.dataDir);
  try {
    const child = NodeChildProcess.spawn(options.daemonBinaryPath, [], {
      env,
      detached: true,
      stdio: ["ignore", "ignore", logFd],
    });
    child.unref();
  } finally {
    if (typeof logFd === "number") {
      NodeFS.closeSync(logFd);
    }
  }
}

function isMatchingHealth(health: DaemonHealth, expectedBuildId: string | null): boolean {
  const confirmationOk = process.platform !== "darwin" || health.requireHostConfirmation;
  return (
    health.ok && confirmationOk && (expectedBuildId === null || health.buildId === expectedBuildId)
  );
}

async function waitForReadyDaemon(
  dataDir: string,
  port: number,
  expectedBuildId: string | null,
): Promise<DaemonEndpoint> {
  for (let attempt = 0; attempt < HEALTH_POLL_ATTEMPTS; attempt += 1) {
    const token = readTokenFile(dataDir, "ui.token");
    const confirmToken = readTokenFile(dataDir, "confirm.token");
    const nextHealth = await fetchDaemonHealth(port);
    if (token !== null && confirmToken !== null && isMatchingHealth(nextHealth, expectedBuildId)) {
      return { port, uiToken: token, confirmToken, dataDir };
    }
    await sleep(HEALTH_POLL_INTERVAL_MS);
  }
  throw new Error(`Timed out waiting for airdustd on 127.0.0.1:${String(port)}`);
}

/**
 * Reuses a matching local `airdustd` instance, gracefully shuts down an outdated owned daemon over
 * authenticated loopback RPC after an app upgrade, or launches the bundled standalone Node 26 SEA
 * daemon in detached mode.
 */
export async function ensureDaemonRunning(options: {
  readonly daemonBinaryPath: string;
  readonly calendarHelperPath: string;
}): Promise<DaemonEndpoint> {
  const dataDir = defaultDataDir({
    platform: process.platform,
    homeDir: NodeOS.homedir(),
    override: process.env["AIRDUST_DATA_DIR"],
  });
  const port = Number(process.env["AIRDUST_PORT"] ?? DEFAULT_PORT);
  const expectedBuildId = computeBinaryBuildId(options.daemonBinaryPath);
  const existingToken = readTokenFile(dataDir, "ui.token");
  const existingConfirmToken = readTokenFile(dataDir, "confirm.token");
  const health = await fetchDaemonHealth(port);
  if (existingToken !== null && health.ok) {
    if (existingConfirmToken !== null && isMatchingHealth(health, expectedBuildId)) {
      return { port, uiToken: existingToken, confirmToken: existingConfirmToken, dataDir };
    }
    const stopped = await requestAuthenticatedDaemonShutdown(dataDir, port, existingToken);
    if (!stopped) {
      if (process.platform === "darwin" || existingConfirmToken === null) {
        throw new Error("Could not replace outdated airdustd instance on loopback port");
      }
      return { port, uiToken: existingToken, confirmToken: existingConfirmToken, dataDir };
    }
  }

  if (!NodeFS.existsSync(options.daemonBinaryPath)) {
    throw new Error(`Bundled airdustd binary not found at ${options.daemonBinaryPath}`);
  }
  spawnDetachedDaemon({
    daemonBinaryPath: options.daemonBinaryPath,
    calendarHelperPath: options.calendarHelperPath,
    dataDir,
    port,
    buildId: expectedBuildId,
  });
  return waitForReadyDaemon(dataDir, port, expectedBuildId);
}
