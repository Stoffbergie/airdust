import type { ChatPersonView } from "@airdust/contracts";

import type { ChatHeading } from "./chatHeading.ts";
import { useChatPerson } from "./useChatPerson.ts";
import type { OpenConversation } from "./useOpenChat.ts";

/** The other person in the one-to-one chat that is open, once something is known about them. */
export function useDmPartner(
  conversation: Pick<OpenConversation, "channelId" | "messages" | "details">,
  heading: ChatHeading | undefined,
  revision: number,
): ChatPersonView | null {
  const isWithOne = heading?.isDirectMessage === true && heading.face?.isGroup !== true;
  const { channelId, messages, details } = conversation;
  const personId = isWithOne
    ? (messages.find(({ isSelf, authorId }) => !isSelf && authorId !== undefined)?.authorId ??
      details?.recentWriters.find(({ isSelf }) => !isSelf)?.id ??
      heading.personId)
    : undefined;
  return useChatPerson({
    channelId,
    personId: personId ?? "",
    isOpen: personId !== undefined,
    revision,
  });
}
