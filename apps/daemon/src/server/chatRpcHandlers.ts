import { markChatThreadRead } from "../adapters/chatInboxProjection.ts";
import { reachChatMessage } from "../adapters/chatMessageReach.ts";
import { readOlderFiles } from "../adapters/chatOlderFiles.ts";
import { isChatConversationAwaited } from "../adapters/chatOpenedConversations.ts";
import {
  deleteOwnChatMessage,
  deleteOwnSampleMessage,
  editOwnChatMessage,
  readOwnChatMessage,
} from "../adapters/chatOwnMessages.ts";
import { toggleProviderReaction } from "../adapters/chatReactions.ts";
import {
  findUsableConversation,
  loadOlderChatMessages,
  markChatRead,
  markProviderChatRead,
  markProviderThreadsRead,
  refreshOpenedChat,
  refreshOpenedThread,
  refreshThreadStart,
  retryOpenedThreadLater,
} from "../adapters/chatReading.ts";
import {
  isChatOutboxMessageStored,
  sendHeldChat,
  stageChatOutboxMessage,
} from "../outbox/heldChat.ts";
import { readMessageText, readWritten } from "../outbox/writtenContent.ts";
import { queryChatMessages } from "../store/ChatQueries.ts";
import { readChatReactions, setOwnChatReaction } from "../store/chatReactions.ts";
import { forgetEmojiCount } from "../store/mostUsedEmoji.ts";
import { hasStoredReplies } from "../store/storedReplies.ts";
import { CHAT_DETAILS_RPC_HANDLERS } from "./chatDetailsRpcHandlers.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { chatClock, optStr, str } from "./rpcHelpers.ts";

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
  const isReached = findUsableConversation(channelId, ctx.store) !== undefined;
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

/** Teams and Slack conversation RPC handlers registered on `DaemonRpcHandlers`. */
export const CHAT_RPC_HANDLERS: Record<string, RpcHandler> = {
  ...CHAT_DETAILS_RPC_HANDLERS,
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
  "chat.reachMessage": async (ctx, p) => {
    try {
      return await reachChatMessage(ctx.store, str(p, "channelId"), str(p, "messageId"));
    } finally {
      ctx.onMutate();
    }
  },
  "chat.markRead": async (ctx, p) => {
    const channelId = str(p, "channelId");
    const { isChanged, threads } = markChatRead(ctx.store, channelId, {
      nowMs: ctx.nowMs(),
      includeThreads: p["includeThreads"] === true,
    });
    if (isChanged) ctx.onMutate();
    if (!ctx.store.safety.allowChatReadMarks) return { ok: true };
    await markProviderChatRead(ctx.store, channelId);
    await markProviderThreadsRead(ctx.store, channelId, threads);
    return { ok: true };
  },
  "chat.markThreadRead": (ctx, p) => {
    const changed = markChatThreadRead(ctx.store, str(p, "channelId"), str(p, "parentId"));
    return changed ? mutate(ctx) : { ok: true };
  },
  "chat.stageMessage": (ctx, p) => {
    const res = stageChatOutboxMessage(ctx.store, ctx.dataDir, {
      sendId: optStr(p, "sendId"),
      channelId: str(p, "channelId"),
      parentId: optStr(p, "parentId"),
      params: p,
    });
    if (res.state === "pending_undo") ctx.onOutboxStaged?.();
    return mutate(ctx, res);
  },
  "chat.isStored": (ctx, p) => isChatOutboxMessageStored(ctx.store, p),
  "chat.sendAgain": async (ctx, p) => {
    const result = await sendHeldChat(ctx.store, str(p, "outboxId"));
    if (result.state === "pending_undo") ctx.onOutboxStaged?.();
    return mutate(ctx, result);
  },
  "chat.toggleReaction": async (ctx, p) => {
    const itemId = str(p, "itemId");
    const emoji = str(p, "emoji", "👍");
    if (ctx.mode === "live") {
      await toggleProviderReaction(ctx.store, { itemId, emoji }, ctx.onMutate).finally(() =>
        forgetEmojiCount(ctx.store.db, itemId),
      );
      return { ok: true };
    }
    const own = readChatReactions(ctx.store, itemId).find((reaction) => reaction.emoji === emoji);
    setOwnChatReaction(ctx.store, itemId, { emoji, isOn: own?.meReacted !== true });
    forgetEmojiCount(ctx.store.db, itemId);
    return mutate(ctx);
  },
  "chat.openForEditing": (ctx, p) => readOwnChatMessage(ctx.store, str(p, "itemId")),
  "chat.editMessage": async (ctx, p) => {
    const { written = [] } = readMessageText(p);
    if (written.length === 0) throw new Error("A message needs some text");
    const original = readWritten(p["original"]) ?? [];
    await editOwnChatMessage(ctx.store, str(p, "itemId"), { original, written });
    return mutate(ctx);
  },
  "chat.deleteMessage": async (ctx, p) => {
    const itemId = str(p, "itemId");
    if (ctx.mode === "live") await deleteOwnChatMessage(ctx.store, itemId);
    else deleteOwnSampleMessage(ctx.store, itemId);
    return mutate(ctx);
  },
};
