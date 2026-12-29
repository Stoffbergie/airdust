import * as Schema from "effect/Schema";

import { SearchResultView } from "@airdust/contracts";

import { queryOpenedItem } from "../store/OpenedItemQuery.ts";
import { querySearchPreview } from "../store/SearchPreviewQuery.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { chatClock, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const decodeResult = Schema.decodeUnknownSync(SearchResultView);

/** RPC methods that read one item, opened or found. */
export const OPEN_ITEM_RPC_HANDLERS: Record<string, RpcHandler> = {
  "inbox.getItem": (ctx, p) =>
    queryOpenedItem(ctx.store.db, {
      id: str(p, "id"),
      liveNowMs: ctx.mode === "live" ? ctx.nowMs() : undefined,
    }) ?? null,
  "search.preview": (ctx, p) =>
    querySearchPreview(ctx.store.db, decodeResult(p["result"]), chatClock(ctx)) ?? null,
};
