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
const UNWANTED = /[?\n]|:\/\/|www\.|\bNONE\b/;

/** What was written for a chat as it was. It is gone when Airdust quits. */
const keptReplies = new Map<string, Promise<string | undefined>>();
let running: AbortController | undefined;

/**
 * Drops what is not a short reply, or has a number in it that nobody in the chat wrote. The
 * apostrophe is the one of the keyboard, so that typing the same words goes on with it.
 */
function checkReply(written: string | undefined, chat: string): string | undefined {
  const reply = written?.trim().replaceAll("’", "'") ?? "";
  if (reply.length > MAX_REPLY_LENGTH || !/\p{L}/u.test(reply) || UNWANTED.test(reply)) {
    return undefined;
  }
  const numbers = reply.match(/\d+/g) ?? [];
  return numbers.every((number) => chat.includes(number)) ? reply : undefined;
}

function keepReply(key: string, reply: Promise<string | undefined>): void {
  keptReplies.set(key, reply);
  const oldest = keptReplies.keys().next().value;
  if (keptReplies.size > MAX_KEPT_REPLIES && oldest !== undefined) keptReplies.delete(oldest);
}

/** Has one reply written at a time. A newer question stops the one before it. */
function askForReply(
  writer: Exclude<ReplyWriterChoice, "off">,
  dataDir: string,
  chat: string,
): Promise<string | undefined> {
  const key = `${writer}\n${chat}`;
  const kept = keptReplies.get(key);
  if (kept !== undefined) return kept;
  running?.abort();
  const started = new AbortController();
  running = started;
  const reply = writeReply(writer, { dataDir, chat, signal: started.signal }).then((written) => {
    if (written === undefined) keptReplies.delete(key);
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
  const chat = readAnswerableChat(ctx.store.db, {
    channelId: str(p, "channelId"),
    parentId: optStr(p, "parentId"),
    clock: chatClock(ctx),
  });
  if (chat === undefined) return null;
  const text = await askForReply(writer, ctx.dataDir, JSON.stringify(chat.messages));
  return text === undefined ? null : { answersId: chat.lastMessageId, text };
}

/** Replies that a program on this Mac suggests, once the person chose one. */
export const SUGGESTED_REPLY_RPC_HANDLERS: Record<string, RpcHandler> = {
  "replyWriters.get": async (ctx) => ({
    chosen: readReplyWriterChoice(ctx.store.db),
    found: await findReplyWriters(ctx.dataDir),
  }),
  "replyWriters.choose": (ctx, p) => {
    const choice = ReplyWriterChoice.literals.find((known) => known === p["choice"]) ?? "off";
    if (choice === "off") running?.abort();
    saveReplyWriterChoice(ctx.store.db, choice);
    return { ok: true };
  },
  "chat.suggestReply": suggestReply,
};
