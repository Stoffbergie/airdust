import * as Schema from "effect/Schema";

import { ChatNotifyView } from "@airdust/contracts";
import { readPlainText } from "@airdust/shared/writtenText";

import { openChatGroup } from "../adapters/chatGroups.ts";
import { chooseChatNotify } from "../adapters/chatNotifyChoice.ts";
import { refreshChatMembers, refreshChatPerson } from "../adapters/chatPeople.ts";
import { continueInWhatsApp } from "../adapters/whatsapp/continueInWhatsapp.ts";
import { readMessageText } from "../outbox/writtenContent.ts";
import { queryChatMembers } from "../store/ChatMembersQuery.ts";
import { queryChatPerson } from "../store/ChatPersonQuery.ts";
import { queryChannelDetails } from "../store/ChatQueries.ts";
import { CALL_RPC_HANDLERS } from "./callRpcHandlers.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { chatClock, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const readNotifyView = Schema.decodeUnknownSync(ChatNotifyView);

/** Handlers for a conversation as a whole and the people in it. */
export const CHAT_DETAILS_RPC_HANDLERS: Record<string, RpcHandler> = {
  ...CALL_RPC_HANDLERS,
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
    };
    return (await openChatGroup(ctx.store, mentioned)) ?? null;
  },
  "chat.setNotify": (ctx, p) => {
    chooseChatNotify(ctx.store, str(p, "channelId"), readNotifyView(p["notify"]), chatClock(ctx));
    ctx.onMutate();
    return { ok: true };
  },
  "chat.continueInWhatsApp": (ctx, p) => {
    if (ctx.mode !== "live") throw new Error("This is a sample chat");
    const { body, written = readPlainText(body) } = readMessageText(p);
    return continueInWhatsApp(ctx.store, str(p, "channelId"), written);
  },
};
