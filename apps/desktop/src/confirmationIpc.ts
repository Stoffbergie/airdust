// @effect-diagnostics globalFetch:off
import * as Electron from "electron";

import type { DaemonEndpoint } from "./daemonProcess.ts";

/** Outcome returned to the renderer after a daemon-enforced Touch ID confirmation flow. */
export interface DesktopConfirmationOutcome {
  readonly ok: boolean;
  readonly cancelled?: boolean | undefined;
  readonly result?: unknown;
  readonly error?: string | undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function postConfirmEndpoint(
  daemon: DaemonEndpoint,
  path: "/api/confirm/prepare" | "/api/confirm/complete",
  payload: Record<string, unknown>,
): Promise<{
  readonly ok: boolean;
  readonly status: number;
  readonly body: Record<string, unknown>;
}> {
  const res = await fetch(`http://127.0.0.1:${String(daemon.port)}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-airdust-confirm-token": daemon.confirmToken,
    },
    body: JSON.stringify(payload),
  });
  let body: Record<string, unknown> = {};
  try {
    const parsed = (await res.json()) as unknown;
    if (isPlainRecord(parsed)) {
      body = parsed;
    }
  } catch {
    body = {};
  }
  return { ok: res.ok, status: res.status, body };
}

async function executeConfirmedAction(
  daemon: DaemonEndpoint,
  method: string,
  params: Record<string, unknown>,
): Promise<DesktopConfirmationOutcome> {
  const prepared = await postConfirmEndpoint(daemon, "/api/confirm/prepare", { method, params });
  const confirmId =
    typeof prepared.body["confirmId"] === "string" ? prepared.body["confirmId"] : "";
  const reason = typeof prepared.body["reason"] === "string" ? prepared.body["reason"] : "";
  if (!prepared.ok || confirmId.length === 0 || reason.length === 0) {
    const detail =
      typeof prepared.body["error"] === "string"
        ? prepared.body["error"]
        : "Could not prepare Touch ID confirmation";
    return { ok: false, error: detail };
  }

  if (process.platform === "darwin") {
    if (!Electron.systemPreferences.canPromptTouchID()) {
      return {
        ok: false,
        error: "Touch ID is unavailable on this Mac. Enable Touch ID to approve privileged access.",
      };
    }
    try {
      await Electron.systemPreferences.promptTouchID(reason);
    } catch {
      return { ok: false, cancelled: true, error: "Touch ID confirmation cancelled" };
    }
  }

  const completed = await postConfirmEndpoint(daemon, "/api/confirm/complete", {
    confirmId,
    method,
    params,
  });
  if (!completed.ok) {
    const detail =
      typeof completed.body["error"] === "string"
        ? completed.body["error"]
        : "Privileged action failed";
    return { ok: false, error: detail };
  }
  return { ok: true, result: completed.body["result"] };
}

/**
 * Registers the host-only IPC handler that prepares a daemon confirmation challenge, prompts macOS
 * Touch ID with daemon-owned reason text, and completes the action using `confirm.token`.
 */
export function registerConfirmationIpcHandlers(getDaemon: () => DaemonEndpoint | null): void {
  let inFlight = false;
  Electron.ipcMain.handle(
    "airdust:confirm-privileged-action",
    async (_event, rawInput: unknown): Promise<DesktopConfirmationOutcome> => {
      if (inFlight) {
        return { ok: false, error: "A confirmation prompt is already in progress" };
      }
      if (!isPlainRecord(rawInput)) {
        return { ok: false, error: "Invalid confirmation request" };
      }
      const method = typeof rawInput["method"] === "string" ? rawInput["method"].trim() : "";
      const params = isPlainRecord(rawInput["params"]) ? rawInput["params"] : {};
      if (method.length === 0) {
        return { ok: false, error: "Missing RPC method" };
      }
      const daemon = getDaemon();
      if (daemon === null) {
        return { ok: false, error: "Airdust daemon is not ready" };
      }
      inFlight = true;
      try {
        return await executeConfirmedAction(daemon, method, params);
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Confirmation request failed",
        };
      } finally {
        inFlight = false;
      }
    },
  );
}
