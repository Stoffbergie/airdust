import { markChatThreadRead } from "../adapters/chatInboxProjection.ts";
import {
  downloadSkippedMessages,
  markProviderChatRead,
  markProviderThreadsRead,
  markQuotedThreadRead,
} from "../adapters/chatProviderReading.ts";
import { markChatRead, readNewestMessage } from "../adapters/chatReading.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

/** Handlers that mark conversations and threads read, here and at their provider. */
export const CHAT_READ_RPC_HANDLERS: Record<string, RpcHandler> = {
  "chat.markRead": async (ctx, p) => {
    const channelId = str(p, "channelId");
    const newest = readNewestMessage(ctx.store, channelId);
    if (newest === undefined) return { ok: true };
    const { isChanged, threads } = markChatRead(ctx.store, channelId, {
      newest,
      nowMs: ctx.nowMs(),
      includeThreads: p["includeThreads"] === true,
    });
    if (isChanged) ctx.onMutate();
    if (!ctx.store.safety.allowChatReadMarks) {
      await downloadSkippedMessages(ctx.store, channelId, ctx.onMutate);
      return { ok: true };
    }
    try {
      await markProviderChatRead(ctx.store, channelId, { newest, onStored: ctx.onMutate });
    } finally {
      await markProviderThreadsRead(ctx.store, channelId, threads);
    }
    return { ok: true };
  },
  "chat.markThreadRead": async (ctx, p) => {
    const channelId = str(p, "channelId");
    if (markChatThreadRead(ctx.store, channelId, str(p, "parentId"))) ctx.onMutate();
    if (!ctx.store.safety.allowChatReadMarks) return { ok: true };
    await markQuotedThreadRead(ctx.store, channelId, ctx.onMutate);
    return { ok: true };
  },
};
