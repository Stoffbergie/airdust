// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalTimers:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { defaultDataDir } from "@airdust/shared/dataDir";

/** Running local `airdustd` connection details used by the main-process API proxy. */
export interface DaemonEndpoint {
  readonly port: number;
  readonly uiToken: string;
  readonly dataDir: string;
}

const DEFAULT_PORT = 4318;
const HEALTH_POLL_ATTEMPTS = 80;
const HEALTH_POLL_INTERVAL_MS = 100;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function readUiToken(dataDir: string): string | null {
  try {
    const raw = NodeFS.readFileSync(NodePath.join(dataDir, "ui.token"), "utf8").trim();
    return raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

async function isDaemonHealthy(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${String(port)}/api/health`);
    return res.ok;
  } catch {
    return false;
  }
}

function spawnDetachedDaemon(options: {
  readonly daemonBinaryPath: string;
  readonly calendarHelperPath: string;
  readonly dataDir: string;
  readonly port: number;
}): void {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    AIRDUST_DATA_DIR: options.dataDir,
    AIRDUST_PORT: String(options.port),
    AIRDUST_CALENDAR_HELPER: options.calendarHelperPath,
  };

  const child = NodeChildProcess.spawn(options.daemonBinaryPath, [], {
    env,
    detached: true,
    stdio: "ignore",
  });
  child.unref();
}

/**
 * Reuses a healthy local `airdustd` instance or launches the bundled standalone Node 26 SEA daemon
 * in detached mode so background indexing survives window teardown.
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
  const existingToken = readUiToken(dataDir);
  if (existingToken !== null && (await isDaemonHealthy(port))) {
    return { port, uiToken: existingToken, dataDir };
  }

  NodeFS.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (!NodeFS.existsSync(options.daemonBinaryPath)) {
    throw new Error(`Bundled airdustd binary not found at ${options.daemonBinaryPath}`);
  }
  spawnDetachedDaemon({
    daemonBinaryPath: options.daemonBinaryPath,
    calendarHelperPath: options.calendarHelperPath,
    dataDir,
    port,
  });

  for (let attempt = 0; attempt < HEALTH_POLL_ATTEMPTS; attempt += 1) {
    const token = readUiToken(dataDir);
    if (token !== null && (await isDaemonHealthy(port))) {
      return { port, uiToken: token, dataDir };
    }
    await sleep(HEALTH_POLL_INTERVAL_MS);
  }
  throw new Error(`Timed out waiting for airdustd on 127.0.0.1:${String(port)}`);
}
