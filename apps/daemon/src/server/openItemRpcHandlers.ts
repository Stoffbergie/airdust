import * as Schema from "effect/Schema";

import { SearchResultView } from "@airdust/contracts";

import { queryChannelsLatest } from "../store/ChannelLatestQuery.ts";
import { queryChatPeople } from "../store/ChatPeopleQuery.ts";
import { queryOpenedItem } from "../store/OpenedItemQuery.ts";
import { querySearchPreview } from "../store/SearchPreviewQuery.ts";
import { readSettledChat } from "../store/SettledChatsQuery.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { chatClock, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const decodeResult = Schema.decodeUnknownSync(SearchResultView);

/**
 * RPC methods that read one item, opened or found, or what is newest in the channels and who is in
 * the chats.
 */
export const OPEN_ITEM_RPC_HANDLERS: Record<string, RpcHandler> = {
  "inbox.getItem": (ctx, p) =>
    queryOpenedItem(ctx.store.db, {
      id: str(p, "id"),
      liveNowMs: ctx.mode === "live" ? ctx.nowMs() : undefined,
    }) ??
    readSettledChat(ctx.store.db, str(p, "id"), chatClock(ctx)) ??
    null,
  "search.preview": (ctx, p) =>
    querySearchPreview(ctx.store.db, decodeResult(p["result"]), chatClock(ctx)) ?? null,
  "search.channelsLatest": (ctx) => queryChannelsLatest(ctx.store.db),
  "search.chatPeople": (ctx) => queryChatPeople(ctx.store.db),
};
