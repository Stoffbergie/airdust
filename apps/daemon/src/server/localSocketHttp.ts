// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { isAccessCall } from "./accessCalls.ts";
import { receiveAgentFile } from "./agentUploads.ts";
import type { DaemonRuntime } from "./DaemonRuntime.ts";
import { readBearerToken, readJsonBody, sendJson } from "./httpHelpers.ts";

/**
 * What needs nothing read: what a connection may do, and what it does with a message it wrote. Its
 * minute to take one back does not wait.
 */
const CALLS_WITHOUT_READING: ReadonlySet<string> = new Set([
  "rights",
  "messages.status",
  "messages.withdraw",
]);

/** Asking for access needs nothing read, and must not tell what is read. */
async function readFor(runtime: DaemonRuntime, method: string, token: string) {
  if (isAccessCall(method) || CALLS_WITHOUT_READING.has(method)) return undefined;
  return runtime.catchUpForReader(token);
}

async function handleLocalCallRequest(
  runtime: DaemonRuntime,
  req: NodeHttp.IncomingMessage,
  res: NodeHttp.ServerResponse,
): Promise<void> {
  try {
    const token = readBearerToken(req);
    const body = await readJsonBody(req);
    const method = String(body["method"] ?? "");
    const params =
      typeof body["params"] === "object" &&
      body["params"] !== null &&
      !Array.isArray(body["params"])
        ? (body["params"] as Record<string, unknown>)
        : {};
    const note = await readFor(runtime, method, token);
    const outcome = await runtime.dispatchLocalAgentCall(token, method, params);
    const notes = outcome.ok ? [note, outcome.note].filter((part) => part !== undefined) : [];
    const answer = notes.length > 0 ? { ...outcome, note: notes.join(" ") } : outcome;
    sendJson(res, outcome.ok ? 200 : 403, answer);
  } catch (err) {
    sendJson(res, 400, {
      ok: false,
      error: err instanceof Error ? err.message : "Local call failed",
    });
  }
}

/** Handles owner-only Unix socket (`d.sock`) health and scoped local-agent calls. */
export async function handleLocalSocketRequest(
  runtime: DaemonRuntime,
  req: NodeHttp.IncomingMessage,
  res: NodeHttp.ServerResponse,
): Promise<void> {
  if (req.headers["origin"] !== undefined) {
    sendJson(res, 403, {
      ok: false,
      error: "Browser Origin headers are forbidden on local socket",
    });
    return;
  }
  const url = req.url ?? "/";
  if (req.method === "GET" && url === "/local/health") {
    sendJson(res, 200, {
      ok: true,
      version: runtime.daemonVersion,
      mode: runtime.mode,
      ...runtime.store.safety,
    });
    return;
  }
  if (req.method === "POST" && url === "/local/call") {
    await handleLocalCallRequest(runtime, req, res);
    return;
  }
  if (req.method === "POST" && url.startsWith("/local/files?")) {
    await receiveAgentFile(runtime, req, res);
    return;
  }
  sendJson(res, 404, { ok: false, error: "Not found" });
}
