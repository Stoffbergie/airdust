// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalTimers:off -- Coordinates local endpoint file and app/helper handover before runtime starts.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { LocalEndpoint, LocalEndpointOwner } from "@teamdust/contracts";

const REAL_ENDPOINT_FILE = "local-endpoint.json";
const SAMPLE_ENDPOINT_FILE = "local-endpoint-sample.json";

export function endpointFilePath(isFakeMode: boolean): string {
  const dir = NodePath.join(NodeOS.homedir(), ".config", "teamdust");
  return NodePath.join(dir, isFakeMode ? SAMPLE_ENDPOINT_FILE : REAL_ENDPOINT_FILE);
}

export function readEndpointFile(isFakeMode: boolean): LocalEndpoint | null {
  const filePath = endpointFilePath(isFakeMode);
  try {
    if (!NodeFS.existsSync(filePath)) return null;
    const raw = JSON.parse(NodeFS.readFileSync(filePath, "utf8")) as Partial<LocalEndpoint>;
    if (
      typeof raw.host !== "string" ||
      typeof raw.port !== "number" ||
      typeof raw.pid !== "number" ||
      (raw.owner !== "app" && raw.owner !== "helper")
    ) {
      return null;
    }
    return {
      host: raw.host,
      port: raw.port,
      pid: raw.pid,
      owner: raw.owner,
      mode: raw.mode === "fake" || raw.mode === "readonly" ? raw.mode : "live",
      startedAt: typeof raw.startedAt === "string" ? raw.startedAt : "",
    };
  } catch {
    return null;
  }
}

export function writeEndpointFile(endpoint: LocalEndpoint, isFakeMode: boolean): void {
  const filePath = endpointFilePath(isFakeMode);
  NodeFS.mkdirSync(NodePath.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp.${process.pid}`;
  NodeFS.writeFileSync(tempPath, `${JSON.stringify(endpoint, null, 2)}\n`, { mode: 0o600 });
  NodeFS.chmodSync(tempPath, 0o600);
  NodeFS.renameSync(tempPath, filePath);
}

export function removeEndpointFileIfOwned(pid: number, isFakeMode: boolean): void {
  const existing = readEndpointFile(isFakeMode);
  if (existing === null || existing.pid !== pid) return;
  try {
    NodeFS.unlinkSync(endpointFilePath(isFakeMode));
  } catch {}
}

async function isEndpointHealthy(endpoint: LocalEndpoint): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1_000);
    try {
      const response = await fetch(`http://${endpoint.host}:${endpoint.port}/health`, {
        signal: controller.signal,
      });
      if (!response.ok) return false;
      const body = (await response.json()) as { ok?: boolean; pid?: number };
      return body.ok === true && body.pid === endpoint.pid;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

/**
 * Coordinates endpoint ownership between `Teamdust.app` and `Teamdust Helper.app`.
 * The desktop app cleanly supersedes a running helper; a helper yields if any healthy server is up.
 */
export async function coordinateEndpointHandover(
  owner: LocalEndpointOwner,
  isFakeMode: boolean,
): Promise<"start" | "alreadyRunning"> {
  const existing = readEndpointFile(isFakeMode);
  if (existing === null || existing.pid === process.pid) {
    return "start";
  }

  const healthy = await isEndpointHealthy(existing);
  if (!healthy) {
    return "start";
  }

  if (owner === "helper") {
    return "alreadyRunning";
  }

  if (existing.owner === "helper") {
    try {
      process.kill(existing.pid, "SIGTERM");
    } catch {}
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (!(await isEndpointHealthy(existing))) break;
    }
  }

  return "start";
}
