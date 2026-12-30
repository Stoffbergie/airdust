import { readPlainText } from "@airdust/shared/writtenText";

import { requireSlackLength } from "../adapters/slack/slackWritten.ts";
import { requireWhatsAppLength } from "../adapters/whatsapp/whatsappWritten.ts";
import type { MessageText } from "./writtenContent.ts";

/** Refuses a text that is too long for the app it goes to. */
export function requireChatLength(accountId: string, { body, written }: MessageText): void {
  if (accountId.startsWith("slack:") && written !== undefined) requireSlackLength(written);
  if (accountId.startsWith("whatsapp:")) requireWhatsAppLength(written ?? readPlainText(body));
}
