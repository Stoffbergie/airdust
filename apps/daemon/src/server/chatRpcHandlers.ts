import {
  loadOlderChatMessages,
  markChatRead,
  markProviderChatRead,
  refreshOpenedChat,
} from "../adapters/chatReading.ts";
import { sendHeldChat } from "../outbox/heldChat.ts";
import { stageChatMessage, toggleChatReaction } from "../store/ChatCalendarMutations.ts";
import { queryChannelDetails, queryChatMessages } from "../store/ChatQueries.ts";
import type { ChatClock } from "../store/chatTimeLabels.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { optStr, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function mutate(ctx: DaemonRpcContext, result: unknown = { ok: true }): unknown {
  ctx.onMutate();
  return result;
}

function chatClock(ctx: DaemonRpcContext): ChatClock {
  return { nowMs: ctx.nowMs(), useUtc: ctx.mode === "local-fixtures" };
}

/** Teams and Slack conversation RPC handlers registered on `DaemonRpcHandlers`. */
export const CHAT_RPC_HANDLERS: Record<string, RpcHandler> = {
  "chat.getStream": (ctx, p) =>
    queryChatMessages(ctx.store.db, {
      channelId: str(p, "channelId"),
      limit: typeof p["limit"] === "number" ? p["limit"] : undefined,
      reachesBackToMs: typeof p["reachesBackToMs"] === "number" ? p["reachesBackToMs"] : undefined,
      reachesMessageId: optStr(p, "reachesMessageId"),
      clock: chatClock(ctx),
    }),
  "chat.getThread": (ctx, p) =>
    queryChatMessages(ctx.store.db, {
      channelId: str(p, "channelId"),
      parentId: str(p, "parentId"),
      clock: chatClock(ctx),
    }),
  "chat.getDetails": (ctx, p) => queryChannelDetails(ctx.store.db, str(p, "channelId")) ?? null,
  "chat.open": async (ctx, p) => {
    const { changed } = await refreshOpenedChat(ctx.store, str(p, "channelId"));
    return changed ? mutate(ctx) : { ok: true };
  },
  "chat.loadOlder": async (ctx, p) => {
    const changed = await loadOlderChatMessages(ctx.store, str(p, "channelId"));
    return changed ? mutate(ctx) : { ok: true };
  },
  "chat.markRead": async (ctx, p) => {
    const channelId = str(p, "channelId");
    if (markChatRead(ctx.store, channelId)) ctx.onMutate();
    if (ctx.store.allowWriteback) await markProviderChatRead(ctx.store, channelId);
    return { ok: true };
  },
  "chat.stageMessage": (ctx, p) => {
    const res = stageChatMessage(ctx.store, {
      channelId: str(p, "channelId"),
      parentId: optStr(p, "parentId"),
      body: str(p, "body"),
      attachmentNames: Array.isArray(p["attachmentNames"])
        ? (p["attachmentNames"] as Array<string>)
        : undefined,
    });
    if (res.state === "pending_undo") ctx.onOutboxStaged?.();
    return mutate(ctx, res);
  },
  "chat.sendAgain": async (ctx, p) => {
    const result = await sendHeldChat(ctx.store, str(p, "outboxId"));
    if (result.state === "pending_undo") ctx.onOutboxStaged?.();
    return mutate(ctx, result);
  },
  "chat.toggleReaction": (ctx, p) => {
    toggleChatReaction(ctx.store, { itemId: str(p, "itemId"), emoji: str(p, "emoji", "👍") });
    return mutate(ctx);
  },
};
