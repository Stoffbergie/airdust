import type { ConfiguredSourceId, SourceConfigPatch } from "@airdust/contracts";

import { applyChatStartMode } from "../adapters/chatStartMode.ts";
import {
  applyNoteAndReminderSettings,
  isNoteFolderIncluded,
  isReminderListIncluded,
} from "../adapters/noteReminderSettings.ts";
import { updateAccountSettings } from "../store/AccountSettingsMutation.ts";
import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { saveSourceConfig } from "../store/AgentSourceMutations.ts";
import {
  querySourceParts,
  setSourceEnabled,
  setSourcePartEnabled,
} from "../store/SourceSwitches.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { optStr, parseSourceConfigPatch, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function mutate(ctx: DaemonRpcContext): unknown {
  ctx.onMutate();
  return { ok: true };
}

/** Reads the sign-in of Teams or Slack on this Mac. Sample data needs none. */
function connectChat(ctx: DaemonRpcContext, source: "teams" | "slack"): unknown {
  if (ctx.mode === "local-fixtures") return { ok: true, isReading: true };
  const name = source === "teams" ? "Teams" : "Slack";
  return ctx.onConnectChat?.(source) ?? { ok: false, error: `${name} cannot be reached right now` };
}

/** What Settings changes about the sources and their accounts, registered on `DaemonRpcHandlers`. */
export const SOURCE_RPC_HANDLERS: Record<string, RpcHandler> = {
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
    if (sourceId === "teams" || sourceId === "slack") {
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
    setSourceEnabled(ctx.store, sourceId as ConfiguredSourceId, p["enabled"] === true);
    ctx.onSourcesChanged?.(false);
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
    if (!enabled && (sourceId === "notes" || sourceId === "reminders")) {
      applyNoteAndReminderSettings(ctx.store, ctx.mode === "local-fixtures");
    }
    ctx.onSourcesChanged?.(false);
    return mutate(ctx);
  },
  "accounts.update": (ctx, p) => {
    updateAccountSettings(ctx.store, {
      accountId: str(p, "accountId"),
      enabled: typeof p["enabled"] === "boolean" ? p["enabled"] : undefined,
      label: optStr(p, "label"),
      icon: optStr(p, "icon"),
    });
    if (typeof p["enabled"] === "boolean") ctx.onSourcesChanged?.(false);
    return mutate(ctx);
  },
  "sources.unlockTeamsSession": (ctx) => connectChat(ctx, "teams"),
  "sources.unlockSlackSession": (ctx) => connectChat(ctx, "slack"),
};
