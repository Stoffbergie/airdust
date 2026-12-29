import { ReplyWriterChoice, type SuggestedReplyView } from "@airdust/contracts";

import { findReplyWriters, writeReply } from "../adapters/replyWriters/replyWriters.ts";
import { readAnswerableChat } from "../store/answerableChat.ts";
import { readReplyWriterChoice, saveReplyWriterChoice } from "../store/replyWriterChoice.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { chatClock, optStr, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const MAX_REPLY_LENGTH = 120;
const MAX_KEPT_REPLIES = 200;
/** A question, a link, a second line, or the word for having nothing to say. */
const UNWANTED = /[?？\r\n]|:\/\/|www\.|\bNONE\b/;
const NUMBER = /\d+(?:[.,:]\d+)*/g;

/** What was written for a chat as it was. It is gone when Airdust quits. */
const keptReplies = new Map<string, Promise<string | undefined>>();

interface RunningReply {
  readonly key: string;
  readonly channelId: string;
  readonly stop: AbortController;
}

/** One for the chat and one for the thread beside it, as both can be open. */
const running = new Map<"chat" | "thread", RunningReply>();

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

function keepReply(key: string, reply: Promise<string | undefined>): void {
  keptReplies.set(key, reply);
  const oldest = keptReplies.keys().next().value;
  if (keptReplies.size > MAX_KEPT_REPLIES && oldest !== undefined) keptReplies.delete(oldest);
}

function stopReply(place: "chat" | "thread"): void {
  const last = running.get(place);
  if (last === undefined) return;
  running.delete(place);
  last.stop.abort();
  keptReplies.delete(last.key);
}

/** Has one reply written at a time. A newer question stops the one before it. */
function askForReply(
  writer: Exclude<ReplyWriterChoice, "off">,
  place: "chat" | "thread",
  options: { readonly dataDir: string; readonly channelId: string; readonly chat: string },
): Promise<string | undefined> {
  const { channelId, chat } = options;
  const key = `${writer} ${place} ${chat}`;
  const kept = keptReplies.get(key);
  if (kept !== undefined) return kept;
  stopReply(place);
  const started: RunningReply = { key, channelId, stop: new AbortController() };
  running.set(place, started);
  const reply = writeReply(writer, { ...options, signal: started.stop.signal })
    .catch(() => undefined)
    .then((written) => {
      if (running.get(place) === started) running.delete(place);
      if (written === undefined && keptReplies.get(key) === reply) keptReplies.delete(key);
      return checkReply(written, chat);
    });
  keepReply(key, reply);
  return reply;
}

async function suggestReply(
  ctx: DaemonRpcContext,
  p: Record<string, unknown>,
): Promise<SuggestedReplyView | null> {
  const writer = readReplyWriterChoice(ctx.store.db);
  if (writer === "off" || ctx.connectivity.isOffline()) return null;
  const channelId = str(p, "channelId");
  const parentId = optStr(p, "parentId");
  for (const [place, started] of running) {
    if (started.channelId !== channelId) stopReply(place);
  }
  const chat = readAnswerableChat(ctx.store.db, {
    channelId,
    parentId,
    clock: chatClock(ctx),
  });
  if (chat === undefined) return null;
  const text = await askForReply(writer, parentId === undefined ? "chat" : "thread", {
    dataDir: ctx.dataDir,
    channelId,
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
    stopReply("chat");
    stopReply("thread");
    saveReplyWriterChoice(ctx.store.db, choice);
    return { ok: true };
  },
  "chat.suggestReply": suggestReply,
};
