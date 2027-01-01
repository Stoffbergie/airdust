import { ReplyWriterChoice, type SuggestedReplyView } from "@airdust/contracts";

import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { chatClock, optStr, str } from "../../server/rpcHelpers.ts";
import { readAnswerableChat } from "../chat/store/list/answerableChat.ts";
import { findReplyWriters, writeReply } from "./replyWriters/replyWriters.ts";
import { readReplyWriterChoice, saveReplyWriterChoice } from "./store/replyWriterChoice.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const MAX_REPLY_LENGTH = 120;
const MAX_KEPT_REPLIES = 200;
const MAX_RUNNING = 3;
const RETRY_FAILED_AFTER_MS = 5 * 60_000;
/** A question, a link, a second line, or the word for having nothing to say. */
const UNWANTED = /[?？\r\n]|:\/\/|www\.|\bNONE\b/;
const NUMBER = /\d+(?:[.,:]\d+)*/g;

interface KeptReply {
  readonly text: Promise<string | undefined>;
  /** On the clock that `performance.now` reads, which goes on in the sample data too. */
  failedAtMs: number | undefined;
}

/** What was written for a chat as it was. It is gone when Airdust quits. */
const keptReplies = new Map<string, KeptReply>();

interface RunningReply {
  readonly key: string;
  readonly stop: AbortController;
}

/** By chat or thread, the oldest first. One goes on when its chat is left, to be there later. */
const running = new Map<string, RunningReply>();

/**
 * Drops what is not a short reply, or has a number in it that nobody in the chat wrote. The
 * apostrophe is the one of the keyboard, so that typing the same words goes on with it.
 */
function checkReply(written: string | undefined, chat: string): string | undefined {
  const reply = written?.trim().replaceAll("’", "'") ?? "";
  if (reply.length > MAX_REPLY_LENGTH || !/\p{L}/u.test(reply) || UNWANTED.test(reply)) {
    return undefined;
  }
  const known = new Set(chat.match(NUMBER));
  return (reply.match(NUMBER) ?? []).every((number) => known.has(number)) ? reply : undefined;
}

/** Finds what is still good. A failed one is, for a while, so a look at its chat starts no other. */
function findKeptReply(key: string): KeptReply | undefined {
  const kept = keptReplies.get(key);
  const failedAtMs = kept?.failedAtMs ?? Infinity;
  return performance.now() - failedAtMs > RETRY_FAILED_AFTER_MS ? undefined : kept;
}

function keepReply(key: string, reply: KeptReply): void {
  keptReplies.delete(key);
  keptReplies.set(key, reply);
  const oldest = keptReplies.keys().next().value;
  if (keptReplies.size > MAX_KEPT_REPLIES && oldest !== undefined) keptReplies.delete(oldest);
}

function describePlace(channelId: string, parentId = ""): string {
  return `${channelId} ${parentId}`;
}

function stopReply(place: string): void {
  const last = running.get(place);
  if (last === undefined) return;
  running.delete(place);
  last.stop.abort();
  keptReplies.delete(last.key);
}

/** Makes room for one more, but not at the cost of the conversation a thread is open beside. */
function stopOldestReply(channelId: string): void {
  if (running.size < MAX_RUNNING) return;
  const oldest = [...running.keys()].find((place) => place !== describePlace(channelId));
  if (oldest !== undefined) stopReply(oldest);
}

/** Has one reply written for a chat as it is. A newer message in it stops the one before. */
function askForReply(
  writer: Exclude<ReplyWriterChoice, "off">,
  options: {
    readonly dataDir: string;
    readonly channelId: string;
    readonly parentId: string | undefined;
    readonly chat: string;
  },
): Promise<string | undefined> {
  const { channelId, parentId, chat } = options;
  const place = describePlace(channelId, parentId);
  const key = `${writer} ${place} ${chat}`;
  const kept = findKeptReply(key);
  if (kept !== undefined) return kept.text;
  stopReply(place);
  stopOldestReply(channelId);
  const started: RunningReply = { key, stop: new AbortController() };
  running.set(place, started);
  const text = writeReply(writer, { ...options, signal: started.stop.signal })
    .catch(() => undefined)
    .then((written) => {
      if (running.get(place) === started) running.delete(place);
      reply.failedAtMs = written === undefined ? performance.now() : undefined;
      return checkReply(written, chat);
    });
  const reply: KeptReply = { text, failedAtMs: undefined };
  keepReply(key, reply);
  return text;
}

async function suggestReply(
  ctx: DaemonRpcContext,
  p: Record<string, unknown>,
): Promise<SuggestedReplyView | null> {
  const writer = readReplyWriterChoice(ctx.store.db);
  if (writer === "off" || ctx.connectivity.isOffline()) return null;
  const channelId = str(p, "channelId");
  const parentId = optStr(p, "parentId");
  const chat = readAnswerableChat(ctx.store.db, {
    channelId,
    parentId,
    clock: chatClock(ctx),
  });
  if (chat === undefined) return null;
  const text = await askForReply(writer, {
    dataDir: ctx.dataDir,
    channelId,
    parentId,
    chat: JSON.stringify(chat.messages),
  });
  return text === undefined ? null : { answersId: chat.lastMessageId, text };
}

/** Replies that a program on this Mac suggests, once the person chose one. */
export const SUGGESTED_REPLY_RPC_HANDLERS: Record<string, RpcHandler> = {
  "replyWriters.get": async (ctx) => {
    const found = await findReplyWriters(ctx.dataDir);
    return { chosen: readReplyWriterChoice(ctx.store.db), found };
  },
  "replyWriters.choose": (ctx, p) => {
    const choice = ReplyWriterChoice.literals.find((known) => known === p["choice"]) ?? "off";
    for (const place of running.keys()) stopReply(place);
    for (const [key, { failedAtMs }] of keptReplies) {
      if (failedAtMs !== undefined) keptReplies.delete(key);
    }
    saveReplyWriterChoice(ctx.store.db, choice);
    return { ok: true };
  },
  "chat.suggestReply": suggestReply,
};
