// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import type { ConfirmationGate } from "./confirmationGate.ts";
import type { DaemonRuntime } from "./DaemonRuntime.ts";
import {
  isAllowedLoopbackHost,
  isAllowedLoopbackOrigin,
  readJsonBody,
  sendJson,
  timingSafeTokenMatch,
} from "./httpHelpers.ts";
import { handleWhatsAppPageRequest } from "./whatsappPageHttp.ts";

/** Context required to authenticate and execute `/api/confirm/*` requests from the desktop host. */
export interface ConfirmHttpContext {
  readonly actualPort: number;
  readonly confirmToken: string;
  readonly runtime: DaemonRuntime;
  readonly gate: ConfirmationGate;
}

function verifyConfirmBoundary(
  ctx: ConfirmHttpContext,
  req: NodeHttp.IncomingMessage,
  res: NodeHttp.ServerResponse,
): boolean {
  if (!isAllowedLoopbackHost(req.headers["host"], ctx.actualPort)) {
    sendJson(res, 403, { ok: false, error: "Forbidden Host header" });
    return false;
  }
  if (!isAllowedLoopbackOrigin(req.headers["origin"])) {
    sendJson(res, 403, { ok: false, error: "Forbidden Origin header" });
    return false;
  }
  const ct = String(req.headers["content-type"] ?? "").toLowerCase();
  if (!ct.startsWith("application/json")) {
    sendJson(res, 415, { ok: false, error: "Content-Type must be application/json" });
    return false;
  }
  const presented = String(req.headers["x-airdust-confirm-token"] ?? "");
  if (!timingSafeTokenMatch(ctx.confirmToken, presented)) {
    sendJson(res, 401, { ok: false, error: "Unauthorized confirmation request" });
    return false;
  }
  return true;
}

/** Reads what a request asks for, or nothing when that is not an object. */
export function extractParams(body: Record<string, unknown>): Record<string, unknown> {
  return typeof body["params"] === "object" &&
    body["params"] !== null &&
    !Array.isArray(body["params"])
    ? (body["params"] as Record<string, unknown>)
    : {};
}

/**
 * Handles what only the desktop host may ask, with the host-only token: `POST
 * /api/confirm/prepare`, `POST /api/confirm/complete`, and `POST /api/whatsapp-page` for its page
 * of WhatsApp Web.
 */
export async function handleConfirmHttpRequest(
  ctx: ConfirmHttpContext,
  req: NodeHttp.IncomingMessage,
  res: NodeHttp.ServerResponse,
  pathname: string,
): Promise<boolean> {
  if (pathname === "/api/whatsapp-page") {
    if (verifyConfirmBoundary(ctx, req, res)) await handleWhatsAppPageRequest(req, res);
    return true;
  }
  if (pathname !== "/api/confirm/prepare" && pathname !== "/api/confirm/complete") {
    return false;
  }
  if (!verifyConfirmBoundary(ctx, req, res)) {
    return true;
  }
  try {
    const body = await readJsonBody(req);
    const method = String(body["method"] ?? "");
    const params = extractParams(body);
    if (pathname === "/api/confirm/prepare") {
      const prepared = ctx.gate.prepare({
        store: ctx.runtime.store,
        mode: ctx.runtime.mode,
        method,
        params,
      });
      sendJson(res, 200, { ok: true, ...prepared });
      return true;
    }
    const confirmId = String(body["confirmId"] ?? "");
    if (
      !ctx.gate.consume({
        store: ctx.runtime.store,
        mode: ctx.runtime.mode,
        confirmId,
        method,
        params,
      })
    ) {
      sendJson(res, 403, { ok: false, error: "Invalid or expired confirmation" });
      return true;
    }
    const result = await ctx.runtime.dispatchUiRpc(method, params);
    sendJson(res, 200, { ok: true, result, revision: ctx.runtime.revisionForWindow() });
    return true;
  } catch (err) {
    sendJson(res, 400, {
      ok: false,
      error: err instanceof Error ? err.message : "Confirmation failed",
    });
    return true;
  }
}
