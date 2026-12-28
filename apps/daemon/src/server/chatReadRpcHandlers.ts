// @effect-diagnostics nodeBuiltinImport:off
import * as NodeTimersPromises from "node:timers/promises";

import type { ChatPosition } from "../adapters/chatDriver.ts";
import { markChatThreadRead } from "../adapters/chatInboxProjection.ts";
import {
  downloadSkippedMessages,
  markProviderChatRead,
  markProviderThreadsRead,
  markQuotedThreadRead,
} from "../adapters/chatProviderReading.ts";
import { markChatRead, readNewestMessage, type ReadThread } from "../adapters/chatReading.ts";
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const LONGEST_FINISH_MS = 5000;

const runningReads = new Set<Promise<void>>();

/** Goes on after the answer, because it can take many downloads and would keep other clicks waiting. */
function runInBackground(work: Promise<void>): void {
  const running = work
    .catch((err: unknown) => reportSyncError("chat-reading", err))
    .finally(() => runningReads.delete(running));
  runningReads.add(running);
}

/** Resolves once the reading that goes on in the background is done, or has taken too long. */
export async function finishRunningReads(): Promise<void> {
  const tooLong = NodeTimersPromises.setTimeout(LONGEST_FINISH_MS, undefined, { ref: false });
  await Promise.race([Promise.all(runningReads), tooLong]);
}

async function finishReading(
  ctx: DaemonRpcContext,
  channelId: string,
  {
    newest,
    threads,
  }: { readonly newest: ChatPosition; readonly threads: ReadonlyArray<ReadThread> },
): Promise<void> {
  if (!ctx.store.safety.allowChatReadMarks) {
    return downloadSkippedMessages(ctx.store, channelId, ctx.onMutate);
  }
  try {
    await markProviderChatRead(ctx.store, channelId, { newest, onStored: ctx.onMutate });
  } finally {
    await markProviderThreadsRead(ctx.store, channelId, threads);
  }
}

/** Handlers that mark conversations and threads read, here and at their provider. */
export const CHAT_READ_RPC_HANDLERS: Record<string, RpcHandler> = {
  "chat.markRead": (ctx, p) => {
    const channelId = str(p, "channelId");
    const shownFromMs = Number(p["shownFromMs"] ?? 0);
    const newest = readNewestMessage(ctx.store, channelId, shownFromMs);
    if (newest === undefined) return { ok: true };
    const { isChanged, threads } = markChatRead(ctx.store, channelId, {
      newest,
      shownFromMs,
      nowMs: ctx.nowMs(),
      includeThreads: p["includeThreads"] === true,
    });
    if (isChanged) ctx.onMutate();
    runInBackground(finishReading(ctx, channelId, { newest, threads }));
    return { ok: true };
  },
  "chat.markThreadRead": (ctx, p) => {
    const channelId = str(p, "channelId");
    if (markChatThreadRead(ctx.store, channelId, str(p, "parentId"))) ctx.onMutate();
    if (ctx.store.safety.allowChatReadMarks) {
      runInBackground(markQuotedThreadRead(ctx.store, channelId, ctx.onMutate));
    }
    return { ok: true };
  },
};
