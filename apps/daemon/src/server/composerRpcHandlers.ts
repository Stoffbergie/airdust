import { openOrCreateChat } from "../adapters/chatOpenOrCreate.ts";
import { findChatDriver } from "../adapters/chatSyncCoordinator.ts";
import { refreshOwnEmoji } from "../adapters/ownEmoji.ts";
import { canReactWith } from "../adapters/reactionKeys.ts";
import { listTeamsReactionEmoji } from "../adapters/teams/teamsReactions.ts";
import { listMostUsedEmoji, listUsedEmoji } from "../store/mostUsedEmoji.ts";
import { queryNewChatDirectory, queryPeopleToMention } from "../store/NewChatQuery.ts";
import { queryNewMessageHints } from "../store/NewMessageHintsQuery.ts";
import { listOwnEmoji } from "../store/ownEmoji.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { optStr, readStringList, requireActiveAccountId, str } from "./rpcHelpers.ts";
import { SUGGESTED_REPLY_RPC_HANDLERS } from "./suggestedReplyRpcHandlers.ts";
import { VOICE_RPC_HANDLERS } from "./voiceRpcHandlers.ts";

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
  "chat.listTeamsReactionEmoji": () => listTeamsReactionEmoji(),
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
