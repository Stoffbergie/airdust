import type { RefObject } from "react";

import type { ChatMessageActions } from "../components/ChatMessageList.tsx";
import type { ConversationPaneProps } from "../components/ConversationPane.tsx";
import { chatDraftKey } from "./chatDelivery.ts";
import { isConversationCovered } from "./useIsCovered.ts";
import { useSteady } from "./useSteady.ts";
import { listWhatsAppActions } from "./whatsappActions.ts";

/** What messages of a conversation offer, as one object for as long as they offer the same. */
export function useMessageActions(
  props: ConversationPaneProps,
  channelId: string,
  conversationRef: RefObject<HTMLElement | null>,
): ChatMessageActions {
  const { conversation, heading } = props;
  return useSteady<ChatMessageActions>({
    onOpenThread: conversation.selectThread,
    onToggleReaction: props.onToggleReaction,
    onOpenChannel: props.onOpenChat,
    onOpenQuoted: (quoted, isClick) =>
      conversation.openQuoted(quoted, {
        isClick,
        showElsewhere: props.onOpenMessage,
        isCovered: () => isConversationCovered(conversationRef.current),
      }),
    allowSend: props.allowSend,
    boxKey: chatDraftKey(channelId),
    ...(heading?.source === "whatsapp" && listWhatsAppActions(channelId, props)),
  });
}
