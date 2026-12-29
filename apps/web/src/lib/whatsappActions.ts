import type { RefObject } from "react";

import { chatDraftKey } from "./chatDelivery.ts";
import { withWhatsAppWindow } from "./whatsappSending.ts";
import { writeInBox } from "./writeInBox.ts";

/** What messages of a WhatsApp chat offer. One that was sent can only be changed in WhatsApp. */
export function listWhatsAppActions(
  channelId: string,
  view: {
    readonly messageBoxRef: RefObject<HTMLDivElement | null>;
    readonly onToggleReaction: (messageId: string, emoji: string) => void;
  },
) {
  return {
    boxKey: undefined,
    onWriteText: (text: string) => writeInBox(chatDraftKey(channelId), view.messageBoxRef, text),
    onToggleReaction: (messageId: string, emoji: string) =>
      void withWhatsAppWindow(() => view.onToggleReaction(messageId, emoji)),
  };
}
