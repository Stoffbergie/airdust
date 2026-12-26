import { queryOpenedItem } from "../store/OpenedItemQuery.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

/** RPC methods that read one opened item. */
export const OPEN_ITEM_RPC_HANDLERS: Record<string, RpcHandler> = {
  "inbox.getItem": (ctx, p) =>
    queryOpenedItem(ctx.store.db, {
      id: str(p, "id"),
      liveNowMs: ctx.mode === "live" ? ctx.nowMs() : undefined,
    }) ?? null,
};
