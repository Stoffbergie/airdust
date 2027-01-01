import type { ChatPersonView } from "@airdust/contracts";

import type { ChatHeading } from "./chatHeading.ts";
import { useChatPerson, useIsChatPersonCurrent } from "./useChatPerson.ts";
import type { OpenConversation } from "./useOpenChat.ts";

/**
 * Whether a chat is with one other person. One that is not in the list is told by its size, which
 * Slack leaves out for some groups.
 */
export function isOneToOneChat(
  heading: ChatHeading | undefined,
  details: OpenConversation["details"],
): boolean {
  const size = details?.memberCount ?? 0;
  const isUnknownSize = heading?.source === "slack" && size === 0;
  const isGroup = heading?.face?.isGroup ?? (size > 2 || isUnknownSize);
  return heading?.isDirectMessage === true && !isGroup;
}

/** Teams lists an older chat by the chat itself instead of by the person. */
const TEAMS_CHAT_START = "19:";

/** Who the other person in a one-to-one chat is, if that can be told. */
export function findDmPartnerId(
  { messages, details }: Pick<OpenConversation, "messages" | "details">,
  heading: ChatHeading | undefined,
): string | undefined {
  if (!isOneToOneChat(heading, details)) return undefined;
  const isListedByChat = heading?.personId?.startsWith(TEAMS_CHAT_START) === true;
  const listedId = isListedByChat ? undefined : heading?.personId;
  return (
    messages.find(({ isSelf, authorId }) => !isSelf && authorId !== undefined)?.authorId ??
    listedId ??
    details?.recentWriters.find(({ isSelf }) => !isSelf)?.id
  );
}

/** The other person in the one-to-one chat that is open, once something is known about them. */
export function useDmPartner(
  conversation: Pick<OpenConversation, "channelId" | "messages" | "details">,
  heading: ChatHeading | undefined,
  revision: number,
): ChatPersonView | null {
  const personId = findDmPartnerId(conversation, heading);
  return useChatPerson({
    channelId: conversation.channelId,
    personId: personId ?? "",
    isOpen: personId !== undefined,
    revision,
  });
}

/** Whether what is known of the other person is as new as the chat list. */
export function useIsDmPartnerCurrent(
  conversation: Pick<OpenConversation, "channelId" | "messages" | "details">,
  heading: ChatHeading | undefined,
  revision: number,
): boolean {
  const personId = findDmPartnerId(conversation, heading) ?? "";
  return useIsChatPersonCurrent(conversation.channelId, personId, revision);
}
