import type { DatabaseSync } from "node:sqlite";

import type { ChatPersonToMention } from "@airdust/contracts";
import type { EveryoneMentionId } from "@airdust/shared/chat/everyoneMention";

import { isGroupChat } from "../list/groupChat.ts";

/** A stored chat a message goes to. */
interface MentionPlace {
  readonly id: string;
  readonly source: string;
  readonly kind: string;
  readonly name: string;
  readonly isInThread: boolean;
}

function toMention(id: EveryoneMentionId, name: string, reach: string): ChatPersonToMention {
  return { id, name, reach, initials: "@", tint: "e" };
}

/**
 * Lists what reaches everyone in a chat, by what its own app calls it. A direct chat has none, and
 * neither has a thread in Slack, which notifies nobody that way.
 */
export function listEveryoneToMention(
  db: DatabaseSync,
  chat: MentionPlace,
): ReadonlyArray<ChatPersonToMention> {
  const { id, source, kind, name, isInThread } = chat;
  const isChannel = kind === "channel";
  if (source === "slack" && isChannel) {
    if (isInThread) return [];
    return [
      toMention("here", "here", "Everyone who is active now"),
      toMention("channel", "channel", "Everyone in this channel"),
    ];
  }
  if (source === "teams" && isChannel) {
    return [toMention("channel", name, "Everyone in this channel")];
  }
  if (source === "teams" && isGroupChat(db, id)) {
    return [toMention("everyone", "Everyone", "Everyone in this chat")];
  }
  return [];
}
