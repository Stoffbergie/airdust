// @effect-diagnostics nodeBuiltinImport:off
import * as NodeTimersPromises from "node:timers/promises";

import type { ChatPosition } from "../adapters/chatDriver.ts";
import { markChatThreadRead } from "../adapters/chatInboxProjection.ts";
import { markOpenedThreadRead, tellProviderRead } from "../adapters/chatOwedReads.ts";
import { markChatRead, readNewestMessage, type ReadThread } from "../adapters/chatReading.ts";
import { refreshChatSeen } from "../adapters/chatSeen.ts";
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import { queryChatMessages } from "../store/ChatQueries.ts";
import { canSeenChange, withSeen } from "../store/chatSeen.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { chatClock, optStr, str } from "./rpcHelpers.ts";

/** How many of the newest messages are looked through for an own one that can still be seen. */
const ASKED_ABOUT = 50;

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const LONGEST_FINISH_MS = 5000;

const runningReads = new Set<Promise<void>>();

/** Goes on after the answer, because it can take many downloads and would keep other clicks waiting. */
export function runInBackground(work: Promise<void>): void {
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
  const reads = [
    ...threads.map((thread) => ({ threadId: thread.parentId, newest: thread.newest })),
    { threadId: channelId, newest },
  ];
  for (const read of reads) {
    await tellProviderRead(ctx.store, { containerId: channelId, ...read }, ctx.onMutate).catch(
      (err: unknown) => reportSyncError("chat-reading", err),
    );
  }
}

/** Handlers that read conversations and mark them read, and that tell who saw them. */
export const CHAT_READ_RPC_HANDLERS: Record<string, RpcHandler> = {
  "chat.getStream": (ctx, p) => {
    const channelId = str(p, "channelId");
    const clock = chatClock(ctx);
    const messages = queryChatMessages(ctx.store.db, {
      channelId,
      limit: typeof p["limit"] === "number" ? p["limit"] : undefined,
      reachesBackToMs: typeof p["reachesBackToMs"] === "number" ? p["reachesBackToMs"] : undefined,
      reachesMessageId: optStr(p, "reachesMessageId"),
      clock,
    });
    return withSeen(ctx.store.db, channelId, messages, clock);
  },
  "chat.askSeen": async (ctx, p) => {
    const channelId = str(p, "channelId");
    const isTold = await refreshChatSeen(ctx.store, channelId, ctx.onMutate);
    if (!isTold) return { canChange: false };
    const clock = chatClock(ctx);
    const messages = queryChatMessages(ctx.store.db, { channelId, limit: ASKED_ABOUT, clock });
    return { canChange: canSeenChange(ctx.store.db, channelId, messages, clock) };
  },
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
    const parentId = str(p, "parentId");
    const hadUnread = markChatThreadRead(ctx.store, channelId, parentId);
    if (hadUnread) ctx.onMutate();
    const thread = { containerId: channelId, parentId, hadUnread };
    runInBackground(markOpenedThreadRead(ctx.store, thread, ctx.onMutate));
    return { ok: true };
  },
};
