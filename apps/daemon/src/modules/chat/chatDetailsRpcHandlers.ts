import * as Schema from "effect/Schema";

import { ChatNotifyView } from "@airdust/contracts";

import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { chatClock, optStr, str } from "../../server/rpcHelpers.ts";
import { queryMessageEvents } from "../calendar/store/MessageEvents.ts";
import { previewPage } from "../links/pagePreview.ts";
import { OWN_PRESENCE_RPC_HANDLERS } from "../presence/ownPresenceRpcHandlers.ts";
import { chooseChatNotify } from "./list/chatNotifyChoice.ts";
import { openChatGroup } from "./people/chatGroups.ts";
import { refreshChatMembers, refreshChatPerson } from "./people/chatPeople.ts";
import { queryChannelDetails } from "./store/ChatQueries.ts";
import { queryLinkedTeamsChat, queryTeamsChatWith } from "./store/list/LinkedChatQuery.ts";
import { querySharedFiles } from "./store/messages/chatFiles.ts";
import { queryChatLinks } from "./store/messages/chatLinks.ts";
import { queryChatMembers } from "./store/people/ChatMembersQuery.ts";
import { queryChatPerson } from "./store/people/ChatPersonQuery.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const readNotifyView = Schema.decodeUnknownSync(ChatNotifyView);

/** Handlers for a conversation as a whole and the people in it. */
export const CHAT_DETAILS_RPC_HANDLERS: Record<string, RpcHandler> = {
  "chat.previewPage": async (ctx, p) => {
    const page = await previewPage(ctx, str(p, "url"));
    return page === undefined
      ? null
      : { title: page.title, hasPicture: page.pictureUrl !== undefined };
  },
  ...OWN_PRESENCE_RPC_HANDLERS,
  "calendar.listMessageEvents": (ctx, p) => queryMessageEvents(ctx.store.db, str(p, "channelId")),
  "chat.getDetails": (ctx, p) =>
    queryChannelDetails(ctx.store.db, str(p, "channelId"), chatClock(ctx)) ?? null,
  "chat.findLinked": (ctx, p) => {
    const personEmail = optStr(p, "personEmail");
    if (personEmail !== undefined) {
      const partner = { personEmail, tenantId: optStr(p, "tenantId") };
      return queryTeamsChatWith(ctx.store.db, partner) ?? null;
    }
    const place = { chatId: str(p, "chatId"), messageId: optStr(p, "messageId") };
    return queryLinkedTeamsChat(ctx.store.db, place) ?? null;
  },
  "chat.getLinks": (ctx, p) => queryChatLinks(ctx.store.db, str(p, "channelId"), chatClock(ctx)),
  "chat.getFiles": (ctx, p) => querySharedFiles(ctx.store.db, str(p, "channelId"), chatClock(ctx)),
  "chat.getMembers": (ctx, p) =>
    queryChatMembers(ctx.store.db, str(p, "channelId"), chatClock(ctx)) ?? null,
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
    const isReached = await refreshChatPerson(
      ctx.store,
      person.channelId,
      person.personId,
      ctx.onMutate,
    );
    return {
      person: queryChatPerson(ctx.store.db, person, chatClock(ctx)) ?? null,
      isReached,
    };
  },
  "chat.openGroup": async (ctx, p) => {
    const mentioned = {
      containerId: str(p, "channelId"),
      messageId: str(p, "messageId"),
      handle: str(p, "handle"),
      isForList: p["isForList"] === true,
      clock: chatClock(ctx),
    };
    return (await openChatGroup(ctx.store, mentioned)) ?? null;
  },
  "chat.setNotify": (ctx, p) => {
    chooseChatNotify(ctx.store, str(p, "channelId"), readNotifyView(p["notify"]), chatClock(ctx));
    ctx.onMutate();
    return { ok: true };
  },
};
