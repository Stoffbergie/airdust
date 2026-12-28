import type { RefObject } from "react";

import { answerMessage } from "./answeredMessage.ts";
import { chatDraftKey } from "./chatDelivery.ts";
import { withWhatsAppWindow } from "./whatsappSending.ts";
import type { ChatEntry } from "./workspaceTypes.ts";

/** What messages of a WhatsApp chat offer. One that was sent can only be changed in WhatsApp. */
export function listWhatsAppActions(
  channelId: string,
  chat: {
    readonly messageBoxRef: RefObject<HTMLElement | null>;
    readonly onToggleReaction: (messageId: string, emoji: string) => void;
  },
) {
  return {
    onOpenThread: undefined,
    boxKey: undefined,
    onToggleReaction: (messageId: string, emoji: string) =>
      void withWhatsAppWindow(() => chat.onToggleReaction(messageId, emoji)),
    onReply: (msg: ChatEntry) =>
      void withWhatsAppWindow(() => {
        answerMessage(chatDraftKey(channelId), msg);
        chat.messageBoxRef.current?.focus();
      }),
  };
}
