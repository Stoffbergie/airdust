// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import type { ConfiguredSourceId, SourceConfigMap } from "@airdust/contracts";

import { applyChatStartMode } from "../adapters/chatStartMode.ts";
import { hasSentCopy } from "../adapters/mail/mailEnvelopeLookup.ts";
import { cancelOutboxMail } from "../outbox/cancelOutboxMail.ts";
import {
  discardHeldMail,
  restoreHeldMail,
  sendHeldMail,
  takeHeldMailToEdit,
} from "../outbox/heldMail.ts";
import { readSendsAt, sendQueuedMailNow } from "../outbox/sendGrace.ts";
import { updateAccountSettings } from "../store/AccountSettingsMutation.ts";
import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import {
  connectNewAgent,
  removeAgent,
  saveSourceConfig,
  setAgentAccounts,
  setAgentDrafting,
  setAgentRevoked,
} from "../store/AgentSourceMutations.ts";
import { cancelStagedChatMessage } from "../store/ChatCalendarMutations.ts";
import { markOnboardingCompleted } from "../store/OnboardingState.ts";
import { updateSafetyPolicy } from "../store/SafetyPolicy.ts";
import { retryAgentKey, startAgentsOver } from "./agentKey.ts";
import { describeAgentSetup } from "./agentSetup.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { optStr, parseSourceConfigPatch, readStringList, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function mutate(ctx: DaemonRpcContext, result: unknown = { ok: true }): unknown {
  ctx.onMutate();
  return result;
}

/** Agent, account, source, safety, and outbox RPC handlers registered on `DaemonRpcHandlers`. */
export const ADMIN_RPC_HANDLERS: Record<string, RpcHandler> = {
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
  "sources.saveConfig": (ctx, p) => {
    const { sourceId, patch } = parseSourceConfigPatch(p);
    const previous = querySourceConfigs(ctx.store.db);
    saveSourceConfig(
      ctx.store,
      sourceId as ConfiguredSourceId,
      patch as SourceConfigMap[ConfiguredSourceId],
      ctx.mode,
    );
    const next = querySourceConfigs(ctx.store.db);
    if (sourceId === "teams" || sourceId === "slack") {
      const { startMode } = next[sourceId];
      if (startMode !== previous[sourceId].startMode) {
        applyChatStartMode(ctx.store, sourceId, startMode);
      }
    }
    ctx.onSourcesChanged?.(next.mail.startMode !== previous.mail.startMode);
    return mutate(ctx);
  },
  "accounts.update": (ctx, p) => {
    updateAccountSettings(ctx.store, {
      accountId: str(p, "accountId"),
      enabled: typeof p["enabled"] === "boolean" ? p["enabled"] : undefined,
      label: optStr(p, "label"),
      icon: optStr(p, "icon"),
    });
    return mutate(ctx);
  },
  "system.completeOnboarding": (ctx) => {
    markOnboardingCompleted(ctx.store);
    return mutate(ctx);
  },
  "system.setSafetyMode": (ctx, p) => {
    return mutate(ctx, updateSafetyPolicy(ctx.store, ctx.mode, p));
  },
  "network.check": async (ctx) => {
    await ctx.connectivity.check();
    return ctx.connectivity.view();
  },
  "network.stayOffline": async (ctx, p) => {
    ctx.connectivity.stayOffline(p["isStayingOffline"] === true);
    await ctx.connectivity.check();
    return ctx.connectivity.view();
  },
  "sources.unlockTeamsSession": (ctx) =>
    ctx.onConnectChat?.("teams") ?? {
      ok: false,
      error: "Teams session unlock is unavailable.",
    },
  "sources.unlockSlackSession": (ctx) =>
    ctx.onConnectChat?.("slack") ?? {
      ok: false,
      error: "Slack session unlock is unavailable.",
    },
  "chat.cancelMessage": (ctx, p) =>
    mutate(ctx, cancelStagedChatMessage(ctx.store, { outboxId: str(p, "outboxId") })),
  "outbox.cancel": (ctx, p) => mutate(ctx, cancelOutboxMail(ctx.store, str(p, "outboxId"))),
  "outbox.send": (ctx, p) => {
    const outboxId = str(p, "outboxId");
    const result = sendHeldMail(ctx.store, outboxId, hasSentCopy);
    ctx.onOutboxStaged?.();
    return mutate(ctx, { ...result, sendsAt: readSendsAt(ctx.store, outboxId) });
  },
  "outbox.sendNow": (ctx, p) => {
    const result = sendQueuedMailNow(ctx.store, str(p, "outboxId"));
    ctx.onSendNow?.();
    return mutate(ctx, result);
  },
  "outbox.edit": (ctx, p) =>
    mutate(ctx, takeHeldMailToEdit(ctx.store, str(p, "outboxId"), hasSentCopy)),
  "outbox.restore": (ctx, p) => mutate(ctx, restoreHeldMail(ctx.store, str(p, "outboxId"))),
  "outbox.discard": (ctx, p) => mutate(ctx, discardHeldMail(ctx.store, str(p, "outboxId"))),
};
