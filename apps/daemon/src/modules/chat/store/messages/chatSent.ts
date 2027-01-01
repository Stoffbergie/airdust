import { readFirstName } from "../list/ChatListQuery.ts";
import { type ChatClock, formatChatSince } from "./chatTimeLabels.ts";

/** Who sent something and when: `Thabo, 09:39`, `You, 23 Dec`. */
export function formatChatSent(
  sent: { readonly name: string; readonly isSelf: boolean; readonly atMs: number },
  clock: ChatClock,
): string {
  return `${sent.isSelf ? "You" : readFirstName(sent.name)}, ${formatChatSince(sent.atMs, clock)}`;
}
