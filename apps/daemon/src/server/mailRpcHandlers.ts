import { queryMailThreadMessage } from "../store/MailDetailQuery.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { listMailFolderRpc, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

/** Mail reading RPC handlers registered on `DaemonRpcHandlers`. */
export const MAIL_RPC_HANDLERS: Record<string, RpcHandler> = {
  "mail.getMessage": (ctx, p) =>
    queryMailThreadMessage(ctx.store.db, str(p, "inboxId"), str(p, "messageId"), ctx.nowMs()) ??
    null,
  "mail.listFolder": (ctx, p) =>
    listMailFolderRpc(ctx.store, ctx.mode === "live" ? ctx.nowMs() : undefined, p),
};
