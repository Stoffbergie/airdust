import { markChatThreadRead } from "../adapters/chatInboxProjection.ts";
import { readOlderFiles } from "../adapters/chatOlderFiles.ts";
import { isChatConversationAwaited } from "../adapters/chatOpenedConversations.ts";
import { refreshChatMembers, refreshChatPerson } from "../adapters/chatPeople.ts";
import { toggleProviderReaction } from "../adapters/chatReactions.ts";
import {
  findUsableConversation,
  loadOlderChatMessages,
  markChatRead,
  markProviderChatRead,
  refreshOpenedChat,
  refreshOpenedThread,
  refreshThreadStart,
  retryOpenedThreadLater,
} from "../adapters/chatReading.ts";
import { sendHeldChat } from "../outbox/heldChat.ts";
import { readMessageText } from "../outbox/writtenContent.ts";
import { stageChatMessage } from "../store/ChatCalendarMutations.ts";
import { queryChatMembers } from "../store/ChatMembersQuery.ts";
import { queryChatPerson } from "../store/ChatPersonQuery.ts";
import { queryChannelDetails, queryChatMessages } from "../store/ChatQueries.ts";
import { readChatReactions, setOwnChatReaction } from "../store/chatReactions.ts";
import type { ChatClock } from "../store/chatTimeLabels.ts";
import { hasStoredReplies } from "../store/storedReplies.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { optStr, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function mutate(ctx: DaemonRpcContext, result: unknown = { ok: true }): unknown {
  ctx.onMutate();
  return result;
}

/** Loads every message of a thread, and returns whether its conversation can be reached. */
async function loadOpenedThread(
  ctx: DaemonRpcContext,
  channelId: string,
  parentId: string,
): Promise<boolean> {
  const isReached = findUsableConversation(channelId) !== undefined;
  const thread = await refreshOpenedThread(ctx.store, channelId, parentId);
  if (thread.changed) ctx.onMutate();
  if (!isReached) return false;
  if (thread.completeFromMs === Number.POSITIVE_INFINITY) {
    throw new Error("The replies of this thread could not be loaded.");
  }
  const start = await refreshThreadStart(ctx.store, channelId, parentId);
  if (start.changed) ctx.onMutate();
  if (start.completeFromMs > 0) {
    throw new Error("Earlier messages in this thread could not be loaded.");
  }
  return true;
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
      includeParent: p["includeParent"] === true,
      clock: chatClock(ctx),
    }),
  "chat.getDetails": (ctx, p) =>
    queryChannelDetails(ctx.store.db, str(p, "channelId"), chatClock(ctx)) ?? null,
  "chat.getMembers": (ctx, p) => queryChatMembers(ctx.store.db, str(p, "channelId")) ?? null,
  "chat.openMembers": async (ctx, p) => {
    await refreshChatMembers(ctx.store, str(p, "channelId"), ctx.onMutate);
    return { ok: true };
  },
  "chat.getPerson": (ctx, p) => {
    const person = { channelId: str(p, "channelId"), personId: str(p, "personId") };
    return queryChatPerson(ctx.store.db, person, chatClock(ctx)) ?? null;
  },
  "chat.openPerson": async (ctx, p) => {
    const person = { channelId: str(p, "channelId"), personId: str(p, "personId") };
    await refreshChatPerson(ctx.store, person.channelId, person.personId, ctx.onMutate);
    return queryChatPerson(ctx.store.db, person, chatClock(ctx)) ?? null;
  },
  "chat.open": async (ctx, p) => {
    const { changed } = await refreshOpenedChat(ctx.store, str(p, "channelId"));
    return changed ? mutate(ctx) : { ok: true };
  },
  "chat.openThread": async (ctx, p) => {
    const channelId = str(p, "channelId");
    const parentId = str(p, "parentId");
    const hasFailed = p["hasFailed"] === true;
    if (hasFailed && isChatConversationAwaited(channelId)) return { isReached: false, hasFailed };
    try {
      const isReached = await loadOpenedThread(ctx, channelId, parentId);
      return { isReached, hasFailed, hasReplies: hasStoredReplies(ctx.store.db, parentId) };
    } catch (error) {
      if (hasFailed || !retryOpenedThreadLater(channelId, error)) throw error;
      return { isReached: false, hasFailed: true };
    }
  },
  "chat.readOlderFiles": async (ctx, p) => {
    const { isReached, hasRead } = await readOlderFiles(
      ctx.store,
      str(p, "channelId"),
      str(p, "messageId"),
    );
    if (hasRead) ctx.onMutate();
    return { isReached };
  },
  "chat.loadOlder": async (ctx, p) => {
    const changed = await loadOlderChatMessages(ctx.store, str(p, "channelId"));
    return changed ? mutate(ctx) : { ok: true };
  },
  "chat.markRead": async (ctx, p) => {
    const channelId = str(p, "channelId");
    if (markChatRead(ctx.store, channelId, ctx.nowMs())) ctx.onMutate();
    if (ctx.store.safety.allowChatReadMarks) await markProviderChatRead(ctx.store, channelId);
    return { ok: true };
  },
  "chat.markThreadRead": (ctx, p) => {
    const changed = markChatThreadRead(ctx.store, str(p, "channelId"), str(p, "parentId"));
    return changed ? mutate(ctx) : { ok: true };
  },
  "chat.stageMessage": (ctx, p) => {
    const res = stageChatMessage(ctx.store, {
      sendId: optStr(p, "sendId"),
      channelId: str(p, "channelId"),
      parentId: optStr(p, "parentId"),
      ...readMessageText(p),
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
  "chat.toggleReaction": async (ctx, p) => {
    const itemId = str(p, "itemId");
    const emoji = str(p, "emoji", "👍");
    if (ctx.mode === "live") {
      await toggleProviderReaction(ctx.store, { itemId, emoji }, ctx.onMutate);
      return { ok: true };
    }
    const own = readChatReactions(ctx.store, itemId).find((reaction) => reaction.emoji === emoji);
    setOwnChatReaction(ctx.store, itemId, { emoji, isOn: own?.meReacted !== true });
    return mutate(ctx);
  },
};
