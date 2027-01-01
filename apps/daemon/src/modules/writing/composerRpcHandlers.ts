import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { optStr, readStringList, requireActiveAccountId, str } from "../../server/rpcHelpers.ts";
import { openOrCreateChat } from "../chat/list/chatOpenOrCreate.ts";
import { canReactWith } from "../chat/reactions/reactionKeys.ts";
import { queryNewChatDirectory, queryPeopleToMention } from "../chat/store/list/NewChatQuery.ts";
import { findChatDriver } from "../chat/sync/chatSyncCoordinator.ts";
import { refreshOwnEmoji } from "../emoji/ownEmoji.ts";
import { listMostUsedEmoji, listUsedEmoji } from "../emoji/store/mostUsedEmoji.ts";
import { listOwnEmoji } from "../emoji/store/storedOwnEmoji.ts";
import { VOICE_RPC_HANDLERS } from "../voice/voiceRpcHandlers.ts";
import { queryNewMessageHints } from "./store/NewMessageHintsQuery.ts";
import { SUGGESTED_REPLY_RPC_HANDLERS } from "./suggestedReplyRpcHandlers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

/** What the box a message is written in asks for, registered on `DaemonRpcHandlers`. */
export const COMPOSER_RPC_HANDLERS: Record<string, RpcHandler> = {
  ...SUGGESTED_REPLY_RPC_HANDLERS,
  ...VOICE_RPC_HANDLERS,
  "chat.listOwnEmoji": async (ctx, p) => {
    const accountId = str(p, "accountId");
    const driver = findChatDriver(ctx.store, accountId);
    if (p["refresh"] === true && driver !== undefined && !ctx.connectivity.isOffline()) {
      if (await refreshOwnEmoji(ctx.store, driver)) ctx.store.bumpRevision();
    }
    return { ...listOwnEmoji(ctx.store.db, accountId), addUrl: driver?.addEmojiUrl };
  },
  "chat.listMostUsedEmoji": (ctx, p) => {
    const accountId = str(p, "accountId");
    return listMostUsedEmoji(ctx.store.db, accountId, (emoji) => canReactWith(accountId, emoji));
  },
  "chat.listUsedEmoji": (ctx, p) => listUsedEmoji(ctx.store.db, str(p, "accountId")),
  "chat.listNewChatOptions": (ctx) => queryNewChatDirectory(ctx.store.db),
  "chat.listPeopleToMention": (ctx, p) =>
    queryPeopleToMention(ctx.store.db, str(p, "channelId"), {
      isInThread: p["isInThread"] === true,
    }),
  "chat.openOrCreate": (ctx, p) =>
    openOrCreateChat(ctx, {
      channelId: optStr(p, "channelId"),
      accountId: optStr(p, "accountId"),
      personIds: readStringList(p, "personIds"),
    }),
  "mail.getNewMessageHints": (ctx, p) =>
    queryNewMessageHints(ctx.store.db, {
      accountId: requireActiveAccountId(ctx.store, p),
      subject: str(p, "subject"),
      chosen: readStringList(p, "chosen").map((address) => address.toLowerCase()),
    }),
};
