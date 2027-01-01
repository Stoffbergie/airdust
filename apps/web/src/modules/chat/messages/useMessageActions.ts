import type { RefObject } from "react";

import { listWhatsAppActions } from "../../whatsapp/whatsappActions.ts";
import type { ConversationPaneProps } from "../conversation/ConversationPane.tsx";
import { isConversationCovered } from "../conversation/useIsCovered.ts";
import { useSteady } from "../conversation/useSteady.ts";
import { chatDraftKey } from "./chatDelivery.ts";
import type { ChatMessageActions } from "./ChatMessageList.tsx";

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
