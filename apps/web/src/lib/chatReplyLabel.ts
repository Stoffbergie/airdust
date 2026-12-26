import type { ChatEntry } from "./workspaceTypes.ts";

/** Writes out a number of replies. */
export function formatReplyCount(count: number): string {
  return count === 1 ? "1 reply" : `${String(count)} replies`;
}

/** Describes the thread under a message, or nothing when it has none. */
export function describeReplies(msg: ChatEntry): string | undefined {
  const count = msg.replyCount > 0 ? formatReplyCount(msg.replyCount) : undefined;
  if (msg.unsentReply === undefined) return count;
  const isWaiting = msg.unsentReply === "waiting";
  if (count === undefined) return isWaiting ? "Reply waiting to send" : "Reply not sent";
  return `${count} · ${isWaiting ? "Waiting to send" : "Not sent"}`;
}
