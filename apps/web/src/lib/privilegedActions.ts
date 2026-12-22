import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc, fetchDaemonHealth } from "@airdust/client-runtime/daemonClient";

import { confirmDesktopPrivilegedAction, isDesktopHost } from "./desktopHost.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";

async function callPossiblyConfirmedRpc(
  method: string,
  params: Record<string, unknown>,
  requiresConfirmation: boolean,
): Promise<
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly cancelled: boolean; readonly error: string }
> {
  try {
    if (requiresConfirmation && isDesktopHost()) {
      const outcome = await confirmDesktopPrivilegedAction(method, params);
      if (!outcome.ok) {
        return {
          ok: false,
          cancelled: outcome.cancelled === true,
          error: outcome.error ?? "Touch ID confirmation failed",
        };
      }
      void fetchDaemonHealth().catch(() => undefined);
      return { ok: true, result: outcome.result };
    }
    const result = await callDaemonRpc<unknown>(method, params);
    return { ok: true, result };
  } catch (err) {
    return {
      ok: false,
      cancelled: false,
      error: err instanceof Error ? err.message : `Action ${method} failed`,
    };
  }
}

/** Runs a privileged mutation through Touch ID confirmation on desktop when widening access. */
export async function runPrivilegedAction(
  ctx: WorkspaceActionContext,
  options: {
    readonly method: string;
    readonly params: Record<string, unknown>;
    readonly requiresConfirmation: boolean;
    readonly toastText?: string | undefined;
  },
): Promise<boolean> {
  const res = await callPossiblyConfirmedRpc(
    options.method,
    options.params,
    options.requiresConfirmation,
  );
  if (!res.ok) {
    if (!res.cancelled) {
      toast(res.error);
    }
    return false;
  }
  await ctx.refreshSnapshot();
  if (options.toastText !== undefined) {
    toast(options.toastText);
  }
  return true;
}

/** Connects a new local agent after host Touch ID confirmation and reveals its one-time token. */
export async function runConnectAgentAction(
  ctx: WorkspaceActionContext,
  clientLabel: string,
  accountIds: ReadonlyArray<string>,
): Promise<boolean> {
  const res = await callPossiblyConfirmedRpc("agents.connect", { clientLabel, accountIds }, true);
  if (!res.ok) {
    if (!res.cancelled) {
      toast(res.error);
    }
    return false;
  }
  const minted = res.result as { readonly agentId: string; readonly token: string };
  await ctx.refreshSnapshot();
  ctx.setSelectedAgentId(minted.agentId);
  ctx.setLastConnectedToken(minted);
  toast(`Connected ${clientLabel} locally — copy one-time token in Agents`);
  return true;
}
