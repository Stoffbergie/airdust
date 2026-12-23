import { queryOpenedItem } from "../store/OpenedItemQuery.ts";
import { queryNoteBody, searchNoteIds } from "../store/SnapshotExtrasQuery.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

/** RPC methods that read one opened item or note. */
export const OPEN_ITEM_RPC_HANDLERS: Record<string, RpcHandler> = {
  "inbox.getItem": (ctx, p) =>
    queryOpenedItem(ctx.store.db, {
      id: str(p, "id"),
      liveNowMs: ctx.mode === "live" ? ctx.nowMs() : undefined,
    }) ?? null,
  "notes.getBody": (ctx, p) => queryNoteBody(ctx.store.db, str(p, "id")) ?? null,
  "notes.search": (ctx, p) => searchNoteIds(ctx.store.db, str(p, "query")),
};
