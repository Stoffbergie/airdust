// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import { SOURCE_RPC_HANDLERS } from "../modules/accounts/sourceRpcHandlers.ts";
import { updateSafetyPolicy } from "../modules/accounts/store/SafetyPolicy.ts";
import { approveAccessRequests } from "../modules/agents/accessRequestAnswers.ts";
import { retryAgentKey, startAgentsOver } from "../modules/agents/agentKey.ts";
import { describeAgentSetup } from "../modules/agents/agentSetup.ts";
import { copyForAgent } from "../modules/agents/copyForAgent.ts";
import { setAgentIcon } from "../modules/agents/store/AgentIcons.ts";
import {
  changeAgent,
  connectNewAgent,
  removeAgent,
  setAgentRevoked,
} from "../modules/agents/store/AgentSourceMutations.ts";
import { FEEDBACK_RPC_HANDLERS } from "../modules/feedback/feedbackRpcHandlers.ts";
import { markOnboardingCompleted } from "../modules/firstRun/store/OnboardingState.ts";
import { NOTIFICATION_RPC_HANDLERS } from "../modules/notifications/notificationRpcHandlers.ts";
import { OUTBOX_RPC_HANDLERS } from "../modules/outbox/outboxRpcHandlers.ts";
import { ownPace } from "../sync/OwnPace.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import {
  decodeAgentChange,
  readChosenIcon,
  readNewRights,
  readStringList,
  str,
} from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function mutate(ctx: DaemonRpcContext, result: unknown = { ok: true }): unknown {
  ctx.onMutate();
  return result;
}

/** Agent, source, safety, and outbox RPC handlers registered on `DaemonRpcHandlers`. */
export const ADMIN_RPC_HANDLERS: Record<string, RpcHandler> = {
  ...SOURCE_RPC_HANDLERS,
  ...FEEDBACK_RPC_HANDLERS,
  "window.noteUse": (_ctx, p) => {
    ownPace.noteUse(p["isUsed"] === true);
    return { ok: true };
  },
  "agents.change": (ctx, p) => {
    changeAgent(ctx.store, str(p, "agentId"), decodeAgentChange(p["change"]));
    return mutate(ctx);
  },
  "agents.setIcon": (ctx, p) => {
    setAgentIcon(ctx.store, str(p, "agentId"), readChosenIcon(p));
    return mutate(ctx);
  },
  "agents.setRevoked": (ctx, p) => {
    setAgentRevoked(ctx.store, { agentId: str(p, "agentId"), revoked: p["revoked"] === true });
    return mutate(ctx);
  },
  "agents.approveRequests": (ctx, p) => mutate(ctx, { agentIds: approveAccessRequests(ctx, p) }),
  "agents.declineRequest": (ctx, p) => {
    const { groupId } = ctx.accessRequests.requireWaiting(str(p, "requestId"));
    ctx.accessRequests.declineGroup(groupId);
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
  "agents.copyText": (ctx, p) => {
    const way = p["way"];
    return copyForAgent(ctx.store, {
      ids: readStringList(p, "ids"),
      way: way === "reference" || way === "context" ? way : undefined,
    });
  },
  "agents.describeSetup": (ctx) => describeAgentSetup(NodePath.dirname(ctx.store.dbPath)),
  "agents.connect": (ctx, p) => {
    const minted = connectNewAgent(ctx.store, {
      clientLabel: str(p, "clientLabel", "Claude Desktop"),
      rights: readNewRights(p),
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
  ...NOTIFICATION_RPC_HANDLERS,
  ...OUTBOX_RPC_HANDLERS,
};
