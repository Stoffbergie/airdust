// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import {
  connectNewAgent,
  removeAgent,
  setAgentAccounts,
  setAgentDrafting,
  setAgentRevoked,
} from "../store/AgentSourceMutations.ts";
import { markOnboardingCompleted } from "../store/OnboardingState.ts";
import { updateSafetyPolicy } from "../store/SafetyPolicy.ts";
import { retryAgentKey, startAgentsOver } from "./agentKey.ts";
import { describeAgentSetup } from "./agentSetup.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { OUTBOX_RPC_HANDLERS } from "./outboxRpcHandlers.ts";
import { readStringList, str } from "./rpcHelpers.ts";
import { SOURCE_RPC_HANDLERS } from "./sourceRpcHandlers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function mutate(ctx: DaemonRpcContext, result: unknown = { ok: true }): unknown {
  ctx.onMutate();
  return result;
}

/** Agent, source, safety, and outbox RPC handlers registered on `DaemonRpcHandlers`. */
export const ADMIN_RPC_HANDLERS: Record<string, RpcHandler> = {
  ...SOURCE_RPC_HANDLERS,
  "agents.setAccounts": (ctx, p) => {
    setAgentAccounts(ctx.store, {
      agentId: str(p, "agentId"),
      accountIds: readStringList(p, "accountIds"),
      enabled: p["enabled"] === true,
    });
    return mutate(ctx);
  },
  "agents.setDrafting": (ctx, p) => {
    setAgentDrafting(ctx.store, { agentId: str(p, "agentId"), canDraft: p["canDraft"] === true });
    return mutate(ctx);
  },
  "agents.setRevoked": (ctx, p) => {
    setAgentRevoked(ctx.store, { agentId: str(p, "agentId"), revoked: p["revoked"] === true });
    return mutate(ctx);
  },
  "agents.remove": (ctx, p) => {
    removeAgent(ctx.store, str(p, "agentId"));
    return mutate(ctx);
  },
  "agents.retryKey": async (ctx) => {
    await retryAgentKey(ctx).finally(ctx.onMutate);
    return { ok: true };
  },
  "agents.startOver": async (ctx) => {
    await startAgentsOver(ctx).finally(ctx.onMutate);
    return { ok: true };
  },
  "agents.connect": (ctx, p) => {
    const minted = connectNewAgent(ctx.store, {
      clientLabel: str(p, "clientLabel", "Claude Desktop"),
      accountIds: readStringList(p, "accountIds"),
      canDraft: p["canDraft"] === true,
    });
    return mutate(ctx, {
      ...minted,
      ...describeAgentSetup(NodePath.dirname(ctx.store.dbPath)),
    });
  },
  "system.completeOnboarding": (ctx) => {
    markOnboardingCompleted(ctx.store);
    return mutate(ctx);
  },
  "system.setSafetyMode": (ctx, p) => {
    return mutate(ctx, updateSafetyPolicy(ctx.store, ctx.mode, p));
  },
  ...OUTBOX_RPC_HANDLERS,
};
