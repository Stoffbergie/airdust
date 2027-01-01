import type { RefObject } from "react";

import { chatDraftKey } from "./chatDelivery.ts";
import { withWhatsAppWindow } from "./whatsappSending.ts";
import { writeInBox } from "./writeInBox.ts";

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
