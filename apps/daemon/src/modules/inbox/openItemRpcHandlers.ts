import * as Schema from "effect/Schema";

import { SearchResultView } from "@airdust/contracts";

import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { chatClock, str } from "../../server/rpcHelpers.ts";
import { queryChannelsLatest } from "../chat/store/list/ChannelLatestQuery.ts";
import { readSettledChat } from "../chat/store/list/SettledChatsQuery.ts";
import { queryChatPeople } from "../chat/store/people/ChatPeopleQuery.ts";
import { querySearchPreview } from "../search/SearchPreviewQuery.ts";
import { queryOpenedItem } from "./store/OpenedItemQuery.ts";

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
