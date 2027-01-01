// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalTimers:off globalDate:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { defaultDataDir } from "@airdust/shared/app/dataDir";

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
const HEALTH_TIMEOUT_MS = 15_000;
const STARTED_POLL_INTERVAL_MS = 10;
const SHUTDOWN_RETRY_INTERVAL_MS = 100;
const READY_TIMEOUT_MS = 75_000;
const SHUTDOWN_REQUEST_ATTEMPTS = 3;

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

/**
 * Tells whether the running daemon was started from this very file. The system sets the file number
 * and the time of the last change itself, so an update that keeps its size and date differs too.
 */
async function readBinaryBuildId(binaryPath: string): Promise<string | null> {
  try {
    const { ino, size, ctimeMs } = await NodeFSP.stat(binaryPath);
    return `${ino}-${size}-${ctimeMs}`;
  } catch {
    return null;
  }
}

async function fetchDaemonHealth(port: number): Promise<DaemonHealth> {
  try {
    const res = await fetch(`http://127.0.0.1:${String(port)}/api/health`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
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

function isConnectionRefused(err: unknown): boolean {
  const cause = err instanceof Error ? err.cause : undefined;
  return cause instanceof Error && "code" in cause && cause.code === "ECONNREFUSED";
}

/**
 * Asks an owned local `airdustd` to stop. It may finish running work first, and the next daemon
 * waits for it to let go of the data directory. A refused connection means it is already gone.
 */
export async function requestAuthenticatedDaemonShutdown(
  port: number,
  uiToken: string,
): Promise<boolean> {
  for (let attempt = 0; attempt < SHUTDOWN_REQUEST_ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${String(port)}/api/shutdown`, {
        method: "POST",
        headers: { "x-airdust-ui-token": uiToken },
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      });
      return res.ok;
    } catch (err) {
      if (isConnectionRefused(err)) return true;
      await sleep(SHUTDOWN_RETRY_INTERVAL_MS);
    }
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
  readonly voiceHelperPath: string;
  readonly whatsappHelperPath: string;
  readonly notifierPath: string;
  readonly dataDir: string;
  readonly port: number;
  readonly buildId: string | null;
}): NodeChildProcess.ChildProcess {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    AIRDUST_DATA_DIR: options.dataDir,
    AIRDUST_PORT: String(options.port),
    AIRDUST_CALENDAR_HELPER: options.calendarHelperPath,
    AIRDUST_VOICE_HELPER: options.voiceHelperPath,
    AIRDUST_WHATSAPP_HELPER: options.whatsappHelperPath,
    AIRDUST_NOTIFIER: options.notifierPath,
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
    child.on("error", (err) => process.stderr.write(`airdustd did not start: ${err.message}\n`));
    child.unref();
    return child;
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

function hasExited(child: NodeChildProcess.ChildProcess): boolean {
  return child.pid === undefined || child.exitCode !== null || child.signalCode !== null;
}

async function waitForReadyDaemon(
  child: NodeChildProcess.ChildProcess,
  dataDir: string,
  port: number,
  expectedBuildId: string | null,
): Promise<DaemonEndpoint> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const token = readTokenFile(dataDir, "ui.token");
    const confirmToken = readTokenFile(dataDir, "confirm.token");
    const nextHealth = await fetchDaemonHealth(port);
    if (token !== null && confirmToken !== null && isMatchingHealth(nextHealth, expectedBuildId)) {
      return { port, uiToken: token, confirmToken, dataDir };
    }
    if (hasExited(child)) {
      throw new Error(
        `Airdust’s background service stopped while starting. Details are in ${NodePath.join(dataDir, "daemon.log")}`,
      );
    }
    await sleep(STARTED_POLL_INTERVAL_MS);
  }
  child.kill();
  throw new Error(
    "Airdust’s background service took too long to start. Try opening Airdust again.",
  );
}

/**
 * Reuses a matching local `airdustd` instance, gracefully shuts down an outdated owned daemon over
 * authenticated loopback RPC after an app upgrade, or launches the bundled standalone Node 26 SEA
 * daemon in detached mode.
 */
export async function ensureDaemonRunning(options: {
  readonly daemonBinaryPath: string;
  readonly calendarHelperPath: string;
  readonly voiceHelperPath: string;
  readonly whatsappHelperPath: string;
  readonly notifierPath: string;
}): Promise<DaemonEndpoint> {
  const dataDir = defaultDataDir({
    platform: process.platform,
    homeDir: NodeOS.homedir(),
    override: process.env["AIRDUST_DATA_DIR"],
  });
  const port = Number(process.env["AIRDUST_PORT"] ?? DEFAULT_PORT);
  const existingToken = readTokenFile(dataDir, "ui.token");
  const existingConfirmToken = readTokenFile(dataDir, "confirm.token");
  const [expectedBuildId, health] = await Promise.all([
    readBinaryBuildId(options.daemonBinaryPath),
    fetchDaemonHealth(port),
  ]);
  if (existingToken !== null) {
    if (existingConfirmToken !== null && isMatchingHealth(health, expectedBuildId)) {
      return { port, uiToken: existingToken, confirmToken: existingConfirmToken, dataDir };
    }
    const stopped = await requestAuthenticatedDaemonShutdown(port, existingToken);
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
  const child = spawnDetachedDaemon({
    daemonBinaryPath: options.daemonBinaryPath,
    calendarHelperPath: options.calendarHelperPath,
    voiceHelperPath: options.voiceHelperPath,
    whatsappHelperPath: options.whatsappHelperPath,
    notifierPath: options.notifierPath,
    dataDir,
    port,
    buildId: expectedBuildId,
  });
  return waitForReadyDaemon(child, dataDir, port, expectedBuildId);
}
