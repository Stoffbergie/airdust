// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { isAccessCall } from "../modules/agents/accessCalls.ts";
import { receiveAgentFile } from "../modules/agents/agentUploads.ts";
import { answerWithNews, HEARD, noteNewsHeard, WAIT } from "../modules/agents/waitForNews.ts";
import type { DaemonRuntime } from "./DaemonRuntime.ts";
import { readBearerToken, readJsonBody, sendJson } from "./httpHelpers.ts";

/**
 * What needs nothing read: what a connection may do, and what it does with a message it wrote.
 * Taking one back does not wait.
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

/** One call of an assistant, as it came in. */
interface LocalCall {
  readonly token: string;
  readonly method: string;
  readonly params: Record<string, unknown>;
  /** Which of the chats that share the connection asks. */
  readonly session: string | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readLocalCall(req: NodeHttp.IncomingMessage): Promise<LocalCall> {
  const token = readBearerToken(req);
  const { method, params, session } = await readJsonBody(req);
  return {
    token,
    method: String(method ?? ""),
    params: isRecord(params) ? params : {},
    session: typeof session === "string" ? session : undefined,
  };
}

/** Answers a call, with the news that the assistant did not hear yet. */
async function answerCall(runtime: DaemonRuntime, res: NodeHttp.ServerResponse, call: LocalCall) {
  const { token, method, params, session } = call;
  const note = await readFor(runtime, method, token);
  const outcome = await runtime.dispatchLocalAgentCall(token, method, params, session);
  if (!outcome.ok) return sendJson(res, 403, outcome);
  const notes = [note, outcome.note].filter((part) => part !== undefined);
  const added = runtime.agentNews.complete({ token, operation: method, outcome, session });
  sendJson(res, 200, {
    ...outcome,
    note: notes.length > 0 ? notes.join(" ") : undefined,
    waitFor: added?.waitFor,
    news: added?.news,
  });
  added?.noteHeard();
}

async function handleLocalCallRequest(
  runtime: DaemonRuntime,
  req: NodeHttp.IncomingMessage,
  res: NodeHttp.ServerResponse,
): Promise<void> {
  try {
    const call = await readLocalCall(req);
    const awaited = { token: call.token, id: String(call.params["id"] ?? "").trim() };
    if (call.method === WAIT) await answerWithNews(runtime, res, awaited);
    else if (call.method === HEARD) noteNewsHeard(runtime, res, awaited);
    else await answerCall(runtime, res, call);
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
