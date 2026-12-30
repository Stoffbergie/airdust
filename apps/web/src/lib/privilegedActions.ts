import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc, fetchDaemonHealth } from "@airdust/client-runtime/daemonClient";
import type { AgentConnectResult } from "@airdust/contracts";
import { readFailure } from "@airdust/shared/knownFailure";

import type { RequestAnswer } from "./accessRequests.ts";
import type { AgentRequest } from "./agentSetup.ts";
import { confirmDesktopPrivilegedAction, isDesktopHost } from "./desktopHost.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";

async function callPossiblyConfirmedRpc(
  method: string,
  params: Record<string, unknown>,
  requiresConfirmation: boolean,
): Promise<
  { readonly ok: true; readonly result: unknown } | { readonly ok: false; readonly failure: Error }
> {
  try {
    if (requiresConfirmation && isDesktopHost()) {
      const outcome = await confirmDesktopPrivilegedAction(method, params);
      if (!outcome.ok) {
        return { ok: false, failure: readFailure(outcome, "Confirmation failed") };
      }
      void fetchDaemonHealth().catch(() => undefined);
      return { ok: true, result: outcome.result };
    }
    const result = await callDaemonRpc<unknown>(method, params);
    return { ok: true, result };
  } catch (err) {
    const failure = err instanceof Error ? err : new Error(`Action ${method} failed`);
    return { ok: false, failure };
  }
}

/** Runs a privileged mutation through confirmation on desktop when widening access. */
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
    toast(res.failure.message);
    return false;
  }
  await ctx.refreshSnapshot();
  if (options.toastText !== undefined) {
    toast(options.toastText);
  }
  return true;
}

/** Gives agents what the person agreed to. Opens the first, unless they went on meanwhile. */
export async function runApproveRequestAction(
  ctx: WorkspaceActionContext,
  given: ReadonlyArray<RequestAnswer>,
): Promise<boolean> {
  const [first] = given;
  if (first === undefined) return false;
  const answers = given.map(({ requestId, rights, icon }) => ({
    requestId,
    accountIds: rights.read,
    draftIds: rights.draft,
    sendIds: rights.write,
    icon,
  }));
  ctx.setSelectedAgentId(first.requestId);
  const res = await callPossiblyConfirmedRpc("agents.approveRequests", { answers }, true);
  if (!res.ok) {
    toast(res.failure.message);
    return false;
  }
  const { agentIds } = res.result as { readonly agentIds: ReadonlyArray<string> };
  await ctx.refreshSnapshot();
  ctx.setSelectedAgentId((openId) =>
    openId === first.requestId ? (agentIds[0] ?? openId) : openId,
  );
  return true;
}

/** Connects a new local agent after confirmation on the desktop and reveals its one-time setup. */
export async function runConnectAgentAction(
  ctx: WorkspaceActionContext,
  request: AgentRequest,
): Promise<boolean> {
  const res = await callPossiblyConfirmedRpc("agents.connect", { ...request }, true);
  if (!res.ok) {
    toast(res.failure.message);
    return false;
  }
  const minted = res.result as AgentConnectResult;
  await ctx.refreshSnapshot();
  ctx.setSelectedAgentId(minted.agentId);
  ctx.setLastConnectedToken(minted);
  return true;
}
