import type { ChatPersonView } from "@airdust/contracts";

import type { ChatHeading } from "./chatHeading.ts";
import { useChatPerson } from "./useChatPerson.ts";
import type { OpenConversation } from "./useOpenChat.ts";

/** Whether a chat is with one other person. One that is not in the list is told by its size. */
export function isOneToOneChat(
  heading: ChatHeading | undefined,
  details: OpenConversation["details"],
): boolean {
  const isGroup = heading?.face?.isGroup ?? (details?.memberCount ?? 0) > 2;
  return heading?.isDirectMessage === true && !isGroup;
}

/** Teams lists an older chat by the chat itself instead of by the person. */
const TEAMS_CHAT_START = "19:";

/** The other person in the one-to-one chat that is open, once something is known about them. */
export function useDmPartner(
  conversation: Pick<OpenConversation, "channelId" | "messages" | "details">,
  heading: ChatHeading | undefined,
  revision: number,
): ChatPersonView | null {
  const { channelId, messages, details } = conversation;
  const isWithOne = isOneToOneChat(heading, details);
  const isListedByChat = heading?.personId?.startsWith(TEAMS_CHAT_START) === true;
  const listedId = isListedByChat ? undefined : heading?.personId;
  const personId = isWithOne
    ? (messages.find(({ isSelf, authorId }) => !isSelf && authorId !== undefined)?.authorId ??
      listedId ??
      details?.recentWriters.find(({ isSelf }) => !isSelf)?.id)
    : undefined;
  return useChatPerson({
    channelId,
    personId: personId ?? "",
    isOpen: personId !== undefined,
    revision,
  });
}
