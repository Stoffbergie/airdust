import type { ChatEntry } from "./workspaceTypes.ts";

/** Writes out a number of replies. */
export function formatReplyCount(count: number): string {
  return count === 1 ? "1 reply" : `${String(count)} replies`;
}

/** Describes the thread under a message, or nothing when it has none. */
export function describeReplies(msg: ChatEntry): string | undefined {
  const count = msg.replyCount > 0 ? formatReplyCount(msg.replyCount) : undefined;
  if (msg.hasUnsentReply !== true) return count;
  return count === undefined ? "Reply not sent" : `${count} · Not sent`;
}

/** Says who wrote the last reply and when, by first name. */
export function describeLastReply(msg: ChatEntry): string | undefined {
  if (msg.lastReply === undefined) return undefined;
  const { author, isSelf, time } = msg.lastReply;
  const [firstName = author] = author.trim().split(/\s+/u);
  return `Last one from ${isSelf ? "you" : firstName}, ${time}`;
}
