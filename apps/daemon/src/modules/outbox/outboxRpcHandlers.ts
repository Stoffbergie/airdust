import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { str } from "../../server/rpcHelpers.ts";
import { readKeptDataView } from "../accounts/store/keptDataSizes.ts";
import { getMailApp } from "../appModules.ts";
import {
  writeKeepChats,
  writeKeepFiles,
  writeKeepRange,
} from "../chat/store/messages/keepRange.ts";
import { clearKeptFiles } from "../files/store/keptFiles.ts";
import { cancelOutboxMail } from "./mail/cancelOutboxMail.ts";
import { takeHeldMailToEdit } from "./mail/heldMail.ts";
import { changeOutboxText, discardOutboxItem, restoreOutboxItem } from "./outboxItemActions.ts";
import { sendOutboxItem } from "./sendOutboxItem.ts";
import { waitsForNetwork } from "./sendTimes.ts";
import { queryBackOnline } from "./store/BackOnlineQuery.ts";
import { cancelStagedChatMessage } from "./store/ChatCalendarMutations.ts";
import { readMessageText } from "./writtenContent.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function mutate(ctx: DaemonRpcContext, result: unknown): unknown {
  ctx.onMutate();
  return result;
}

/** Everything a person can do with what waits to be sent, and with the connection it waits for. */
export const OUTBOX_RPC_HANDLERS: Record<string, RpcHandler> = {
  "network.check": async (ctx) => {
    await ctx.connectivity.check();
    return ctx.connectivity.view();
  },
  "network.stayOffline": async (ctx, p) => {
    ctx.connectivity.stayOffline(p["isStayingOffline"] === true);
    await ctx.connectivity.check();
    return ctx.connectivity.view();
  },
  "network.whatChanged": (ctx) => queryBackOnline(ctx.store) ?? null,
  "network.forgetTimeAway": (ctx, p) => {
    const backAt = typeof p["backAt"] === "number" ? p["backAt"] : undefined;
    ctx.connectivity.forgetTimeAway(backAt);
    return ctx.connectivity.view();
  },
  "keptData.get": (ctx) => readKeptDataView(ctx.store, ctx.dataDir, ctx.mode),
  "keptData.setRange": (ctx, p) => {
    writeKeepRange(ctx.store, p["range"]);
    ctx.onKeptDataChanged?.();
    ctx.onMutate();
    return readKeptDataView(ctx.store, ctx.dataDir, ctx.mode);
  },
  "keptData.setKeepChats": (ctx, p) => {
    writeKeepChats(ctx.store, p["keepChats"] === true);
    ctx.onKeptDataChanged?.();
    ctx.onMutate();
    return readKeptDataView(ctx.store, ctx.dataDir, ctx.mode);
  },
  "keptData.setKeepFiles": async (ctx, p) => {
    const keepFiles = p["keepFiles"] === true;
    writeKeepFiles(ctx.store, keepFiles);
    if (!keepFiles) {
      await clearKeptFiles(ctx.dataDir);
      ctx.store.bumpRevision();
    }
    ctx.onMutate();
    return readKeptDataView(ctx.store, ctx.dataDir, ctx.mode);
  },
  "chat.cancelMessage": (ctx, p) => {
    const result = cancelStagedChatMessage(ctx.store, {
      outboxId: str(p, "outboxId"),
    });
    if (result.cancelled && result.keptUncertain !== true) ctx.onSendNow?.();
    return mutate(ctx, result);
  },
  "outbox.hasUnsent": (ctx) =>
    ctx.store.db
      .prepare(
        `SELECT EXISTS (SELECT 1 FROM outbox WHERE state IN ('pending_undo', 'dispatching')) AS hasUnsent`,
      )
      .get(),
  "outbox.cancel": (ctx, p) => mutate(ctx, cancelOutboxMail(ctx.store, str(p, "outboxId"))),
  "outbox.send": async (ctx, p) => {
    const outboxId = str(p, "outboxId");
    const result = await sendOutboxItem(ctx.store, outboxId, {
      hasSentCopy: getMailApp().hasSentCopy,
      withoutQuote: p["withoutQuote"] === true,
    });
    await ctx.connectivity.check();
    ctx.onOutboxStaged?.();
    const isWaiting = waitsForNetwork(ctx.store, outboxId);
    ctx.onSendNow?.();
    return mutate(ctx, { ...result, isWaiting });
  },
  "outbox.edit": (ctx, p) =>
    mutate(ctx, takeHeldMailToEdit(ctx.store, str(p, "outboxId"), getMailApp().hasSentCopy)),
  "outbox.restore": (ctx, p) => {
    const result = restoreOutboxItem(ctx.store, str(p, "outboxId"));
    ctx.onOutboxStaged?.();
    ctx.onSendNow?.();
    return mutate(ctx, result);
  },
  "outbox.discard": (ctx, p) => {
    const result = discardOutboxItem(ctx.store, str(p, "outboxId"));
    ctx.onSendNow?.();
    return mutate(ctx, result);
  },
  "outbox.change": (ctx, p) => {
    if (p["body"] === undefined && p["written"] === undefined) {
      throw new Error("The new text is missing");
    }
    return mutate(ctx, changeOutboxText(ctx.store, str(p, "outboxId"), readMessageText(p)));
  },
};
