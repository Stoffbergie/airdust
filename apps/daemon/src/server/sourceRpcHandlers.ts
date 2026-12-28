import type { ChatSourceId, ConfiguredSourceId, SourceConfigPatch } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES, isChatSource } from "@airdust/shared/chatSources";

import { applyChatStartMode } from "../adapters/chatStartMode.ts";
import {
  applyNoteAndReminderSettings,
  isNoteFolderIncluded,
  isReminderListIncluded,
} from "../adapters/noteReminderSettings.ts";
import { takeBackAgentReplies } from "../outbox/takeBackReplies.ts";
import { updateAccountSettings } from "../store/AccountSettingsMutation.ts";
import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { saveSourceConfig } from "../store/AgentSourceMutations.ts";
import { querySourceParts } from "../store/FolderPartInventory.ts";
import { sqlGet } from "../store/queryRows.ts";
import { setSourceEnabled, setSourcePartEnabled } from "../store/SourceSwitches.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { optStr, parseSourceConfigPatch, str } from "./rpcHelpers.ts";
import { WHATSAPP_RPC_HANDLERS } from "./whatsappRpcHandlers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

/** Ends a change. What an agent was sending from an account that is off now waits as a draft. */
function mutate(ctx: DaemonRpcContext): unknown {
  takeBackAgentReplies(ctx.store);
  ctx.onMutate();
  return { ok: true };
}

/** Reads the sign-in of a chat app on this Mac. Sample data needs none. */
function connectChat(
  ctx: DaemonRpcContext,
  source: ChatSourceId,
  p: Record<string, unknown>,
): unknown {
  if (ctx.mode === "local-fixtures") return { ok: true, isReading: true };
  const error = `${CHAT_SOURCE_NAMES[source]} cannot be reached right now`;
  return ctx.onConnectChat?.(source, optStr(p, "accountId")) ?? { ok: false, error };
}

/** What Settings changes about the sources and their accounts, registered on `DaemonRpcHandlers`. */
export const SOURCE_RPC_HANDLERS: Record<string, RpcHandler> = {
  ...WHATSAPP_RPC_HANDLERS,
  "sources.saveConfig": (ctx, p) => {
    const { sourceId, patch } = parseSourceConfigPatch(p);
    const previous = querySourceConfigs(ctx.store.db);
    saveSourceConfig(
      ctx.store,
      sourceId as ConfiguredSourceId,
      patch as SourceConfigPatch<ConfiguredSourceId>,
      ctx.mode,
    );
    const next = querySourceConfigs(ctx.store.db);
    if (isChatSource(sourceId)) {
      const { startMode } = next[sourceId];
      if (startMode !== previous[sourceId].startMode) {
        applyChatStartMode(ctx.store, sourceId, startMode);
      }
    }
    if (sourceId === "notes" || sourceId === "reminders") {
      applyNoteAndReminderSettings(ctx.store, ctx.mode === "local-fixtures");
    }
    ctx.onSourcesChanged?.(next.mail.startMode !== previous.mail.startMode);
    return mutate(ctx);
  },
  "sources.setEnabled": (ctx, p) => {
    const { sourceId } = parseSourceConfigPatch({ ...p, patch: {} });
    const enabled = p["enabled"] === true;
    setSourceEnabled(ctx.store, sourceId as ConfiguredSourceId, enabled);
    const disabledChat = !enabled && isChatSource(sourceId) ? sourceId : undefined;
    ctx.onSourcesChanged?.(false, disabledChat);
    return mutate(ctx);
  },
  "sources.listParts": (ctx, p) => {
    const { notes, reminders } = querySourceConfigs(ctx.store.db);
    const isFixture = ctx.mode === "local-fixtures";
    return querySourceParts(
      ctx.store.db,
      str(p, "sourceId"),
      (sourceId, name, key) =>
        sourceId === "notes"
          ? isNoteFolderIncluded(name, notes, isFixture, key)
          : isReminderListIncluded(name, reminders, isFixture, key),
      isFixture,
    );
  },
  "sources.setPartEnabled": (ctx, p) => {
    const sourceId = str(p, "sourceId");
    const enabled = p["enabled"] === true;
    setSourcePartEnabled(ctx.store, {
      sourceId,
      partId: str(p, "partId"),
      enabled,
    });
    if (sourceId === "reminders" || (!enabled && sourceId === "notes")) {
      applyNoteAndReminderSettings(ctx.store, ctx.mode === "local-fixtures");
    }
    ctx.onSourcesChanged?.(false);
    return mutate(ctx);
  },
  "accounts.update": (ctx, p) => {
    const accountId = str(p, "accountId");
    const enabled = typeof p["enabled"] === "boolean" ? p["enabled"] : undefined;
    updateAccountSettings(ctx.store, {
      accountId,
      enabled,
      label: optStr(p, "label"),
      icon: optStr(p, "icon"),
    });
    if (enabled !== undefined) {
      const source = !enabled
        ? sqlGet<{ readonly source: string }>(
            ctx.store.db,
            `SELECT source FROM accounts WHERE id = ?`,
            accountId,
          )?.source
        : undefined;
      const disabledChat = isChatSource(source) ? source : undefined;
      ctx.onSourcesChanged?.(false, disabledChat);
    }
    return mutate(ctx);
  },
  "sources.unlockTeamsSession": (ctx, p) => connectChat(ctx, "teams", p),
  "sources.unlockSlackSession": (ctx, p) => connectChat(ctx, "slack", p),
  "sources.unlockWhatsappSession": (ctx, p) => connectChat(ctx, "whatsapp", p),
};
