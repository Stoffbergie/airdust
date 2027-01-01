import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { chatClock, str } from "../../server/rpcHelpers.ts";
import { forgetEmojiCount } from "../emoji/store/mostUsedEmoji.ts";
import { toggleOwnReaction } from "./reactions/chatReactions.ts";
import { queryReactors } from "./store/messages/ReactorsQuery.ts";
import { readChatReactions, setOwnChatReaction } from "./store/messages/storedReactions.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

/** Handlers for the reactions on a message. */
export const CHAT_REACTION_RPC_HANDLERS: Record<string, RpcHandler> = {
  "chat.toggleReaction": async (ctx, p) => {
    const itemId = str(p, "itemId");
    const emoji = str(p, "emoji", "👍");
    if (ctx.mode === "live") {
      await toggleOwnReaction(ctx.store, { itemId, emoji }, ctx.onMutate);
      return { ok: true };
    }
    const own = readChatReactions(ctx.store, itemId).find((reaction) => reaction.emoji === emoji);
    const isOn = own?.meReacted !== true;
    setOwnChatReaction(ctx.store, itemId, { emoji, isOn, atMs: ctx.nowMs() });
    forgetEmojiCount(ctx.store.db, itemId);
    ctx.onMutate();
    return { ok: true };
  },
  "chat.getReactors": (ctx, p) => {
    const reaction = { itemId: str(p, "itemId"), emoji: str(p, "emoji") };
    return queryReactors(ctx.store.db, reaction, chatClock(ctx)) ?? null;
  },
};
