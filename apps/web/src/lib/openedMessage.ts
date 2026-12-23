import type { MailThreadMessage } from "@airdust/contracts";
import { rowIdOfShownMessage } from "@airdust/shared/mailMessageId";

/** Whether a search result meant this message. */
export function isMessageOpened(
  message: MailThreadMessage,
  openedMessageId: string | null,
): boolean {
  return rowIdOfShownMessage(message.id) === openedMessageId;
}
