import type { RefObject } from "react";

import { chatDraftKey } from "../chat/messages/chatDelivery.ts";
import { writeInBox } from "../writing/editor/writeInBox.ts";
import { withWhatsAppWindow } from "./whatsappSending.ts";

/** What messages of a WhatsApp chat offer. Only the last own one can be edited, with Arrow up. */
export function listWhatsAppActions(
  channelId: string,
  view: {
    readonly messageBoxRef: RefObject<HTMLDivElement | null>;
    readonly onToggleReaction: (messageId: string, emoji: string) => void;
  },
) {
  return {
    hasOwnMenu: false,
    onWriteText: (text: string) => writeInBox(chatDraftKey(channelId), view.messageBoxRef, text),
    onToggleReaction: (messageId: string, emoji: string) =>
      void withWhatsAppWindow(() => view.onToggleReaction(messageId, emoji)),
  };
}
