import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { chatClock, optStr, refuse, reportStaged, str } from "../../server/rpcHelpers.ts";
import { canQuoteMessage } from "../appModules.ts";
import {
  isChatOutboxMessageStored,
  sendHeldChat,
  stageChatOutboxMessage,
} from "../outbox/chat/heldChat.ts";
import { readMessageText, readWritten } from "../outbox/writtenContent.ts";
import { hasStoredReplies } from "../writing/store/storedReplies.ts";
import { CHAT_DETAILS_RPC_HANDLERS } from "./chatDetailsRpcHandlers.ts";
import { CHAT_REACTION_RPC_HANDLERS } from "./chatReactionRpcHandlers.ts";
import { CHAT_READ_RPC_HANDLERS } from "./chatReadRpcHandlers.ts";
import { isChatConversationAwaited } from "./list/chatOpenedConversations.ts";
import { reachChatMessage } from "./messages/chatMessageReach.ts";
import { readOlderFiles } from "./messages/chatOlderFiles.ts";
import {
  deleteOwnChatMessage,
  deleteOwnSampleMessage,
  editOwnChatMessage,
  readOwnChatMessage,
} from "./messages/chatOwnMessages.ts";
import {
  findUsableConversation,
  askForOlderMessages,
  refreshOpenedChat,
  refreshOpenedThread,
  refreshThreadStart,
  retryOpenedThreadLater,
} from "./reading/chatReading.ts";
import { queryChatMessages } from "./store/ChatQueries.ts";
import { chooseQuote } from "./store/messages/quotedThreads.ts";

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
  const revision = ctx.store.revision;
  const start = await refreshThreadStart(ctx.store, channelId, parentId).finally(() => {
    if (ctx.store.revision !== revision) ctx.onMutate();
  });
  if (start.completeFromMs > 0) {
    throw new Error("Earlier messages in this thread could not be loaded.");
  }
  return true;
}

/** Teams and Slack conversation RPC handlers registered on `DaemonRpcHandlers`. */
export const CHAT_RPC_HANDLERS: Record<string, RpcHandler> = {
  ...CHAT_DETAILS_RPC_HANDLERS,
  ...CHAT_READ_RPC_HANDLERS,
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
    const changed = await askForOlderMessages(ctx.store, str(p, "channelId"));
    return changed ? mutate(ctx) : { ok: true };
  },
  "chat.reachMessage": async (ctx, p) => {
    try {
      return await reachChatMessage(ctx.store, str(p, "channelId"), str(p, "messageId"));
    } finally {
      ctx.onMutate();
    }
  },
  "chat.stageMessage": (ctx, p) => {
    const res = stageChatOutboxMessage(ctx.store, ctx.dataDir, {
      sendId: optStr(p, "sendId"),
      channelId: str(p, "channelId"),
      parentId: optStr(p, "parentId"),
      params: p,
    });
    return reportStaged(ctx, res);
  },
  "chat.canQuote": (ctx, p) => {
    const channelId = str(p, "channelId");
    const answersId = optStr(p, "answersId");
    const quotesId =
      answersId ?? chooseQuote(ctx.store.db, { channelId, parentId: optStr(p, "parentId") });
    return {
      canQuote: quotesId === undefined || canQuoteMessage(ctx.store, channelId, quotesId),
    };
  },
  "chat.isStored": (ctx, p) => isChatOutboxMessageStored(ctx.store, p),
  "chat.sendAgain": async (ctx, p) => {
    const result = await sendHeldChat(ctx.store, str(p, "outboxId"), {
      withoutQuote: p["withoutQuote"] === true,
    });
    if (result.state === "pending_undo") ctx.onOutboxStaged?.();
    return mutate(ctx, result);
  },
  ...CHAT_REACTION_RPC_HANDLERS,
  "chat.openForEditing": (ctx, p) => readOwnChatMessage(ctx.store, str(p, "itemId")),
  "chat.editMessage": async (ctx, p) => {
    const { written = [] } = readMessageText(p);
    if (written.length === 0) refuse("A message needs some text");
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
