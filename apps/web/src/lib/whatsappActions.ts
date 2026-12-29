import { withWhatsAppWindow } from "./whatsappSending.ts";

/** What messages of a WhatsApp chat offer. One that was sent can only be changed in WhatsApp. */
export function listWhatsAppActions(onToggleReaction: (messageId: string, emoji: string) => void) {
  return {
    boxKey: undefined,
    onToggleReaction: (messageId: string, emoji: string) =>
      void withWhatsAppWindow(() => onToggleReaction(messageId, emoji)),
  };
}
