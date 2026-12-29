import { ReplyWriterChoice, type SuggestedReplyView } from "@airdust/contracts";

import { findReplyWriters, writeReply } from "../adapters/replyWriters/replyWriters.ts";
import { readAnswerableChat } from "../store/answerableChat.ts";
import { readReplyWriterChoice, saveReplyWriterChoice } from "../store/replyWriterChoice.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { chatClock, optStr, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const MAX_REPLY_LENGTH = 120;
const MAX_KEPT_REPLIES = 200;
const MAX_RUNNING = 3;
const RETRY_FAILED_AFTER_MS = 5 * 60_000;
/** A question, a link, a second line, or the word for having nothing to say. */
const UNWANTED = /[?？\r\n]|:\/\/|www\.|\bNONE\b/;
const NUMBER = /\d+(?:[.,:]\d+)*/g;

interface KeptReply {
  readonly askedAtMs: number;
  readonly text: Promise<string | undefined>;
  hasFailed: boolean;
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
function findKeptReply(key: string, nowMs: number): KeptReply | undefined {
  const kept = keptReplies.get(key);
  const isOver = kept?.hasFailed === true && nowMs - kept.askedAtMs > RETRY_FAILED_AFTER_MS;
  return isOver ? undefined : kept;
}

function keepReply(key: string, reply: KeptReply): void {
  keptReplies.set(key, reply);
  const oldest = keptReplies.keys().next().value;
  if (keptReplies.size > MAX_KEPT_REPLIES && oldest !== undefined) keptReplies.delete(oldest);
}

function stopReply(place: string): void {
  const last = running.get(place);
  if (last === undefined) return;
  running.delete(place);
  last.stop.abort();
  keptReplies.delete(last.key);
}

/** Has one reply written for a chat as it is. A newer message in it stops the one before. */
function askForReply(
  writer: Exclude<ReplyWriterChoice, "off">,
  place: string,
  options: { readonly dataDir: string; readonly chat: string; readonly nowMs: number },
): Promise<string | undefined> {
  const { chat, nowMs } = options;
  const key = `${writer} ${place} ${chat}`;
  const kept = findKeptReply(key, nowMs);
  if (kept !== undefined) return kept.text;
  stopReply(place);
  const oldest = running.keys().next().value;
  if (running.size >= MAX_RUNNING && oldest !== undefined) stopReply(oldest);
  const started: RunningReply = { key, stop: new AbortController() };
  running.set(place, started);
  const text = writeReply(writer, { ...options, signal: started.stop.signal })
    .catch(() => undefined)
    .then((written) => {
      if (running.get(place) === started) running.delete(place);
      reply.hasFailed = written === undefined;
      return checkReply(written, chat);
    });
  const reply: KeptReply = { askedAtMs: nowMs, text, hasFailed: false };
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
  const clock = chatClock(ctx);
  const chat = readAnswerableChat(ctx.store.db, { channelId, parentId, clock });
  if (chat === undefined) return null;
  const text = await askForReply(writer, `${channelId} ${parentId ?? ""}`, {
    dataDir: ctx.dataDir,
    chat: JSON.stringify(chat.messages),
    nowMs: clock.nowMs,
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
    saveReplyWriterChoice(ctx.store.db, choice);
    return { ok: true };
  },
  "chat.suggestReply": suggestReply,
};
