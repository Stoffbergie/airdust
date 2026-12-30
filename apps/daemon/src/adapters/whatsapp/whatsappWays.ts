import type { WhatsAppSession } from "./whatsappFolder.ts";
import { isPageLinked } from "./whatsappPage.ts";
import { findSendShortcut, hasSendShortcut } from "./whatsappShortcut.ts";
import { mayUseWindows } from "./whatsappWindow.ts";
import { describeWindowChat, type PlaceInWhatsApp, type WindowChat } from "./whatsappWindowChat.ts";

/** By the shortcut the person added, or in WhatsApp's own window. */
export type SendWay =
  | { readonly shortcutId: string; readonly to: string }
  | { readonly describeChat: () => WindowChat };

/** What a message is made of, as far as that decides how it can be sent. */
interface MessageParts {
  readonly hasText: boolean;
  readonly hasFiles: boolean;
  readonly isAnswer: boolean;
}

/**
 * Finds what is needed to send a message, or says what is missing. A text goes out by the shortcut
 * the person added, or on the linked page. Files and answers go through WhatsApp's own window.
 */
export async function findShortcut(
  parts: MessageParts,
): Promise<{ readonly shortcutId?: string | undefined } | string> {
  const { hasText, hasFiles, isAnswer } = parts;
  if (!hasText && !hasFiles) return "empty_message_body";
  if ((hasFiles || isAnswer) && !(await mayUseWindows())) return "whatsapp_no_access";
  if (!hasText || isAnswer) return {};
  const shortcutId = await findSendShortcut();
  if (shortcutId === undefined && !isPageLinked()) return "whatsapp_no_shortcut";
  return { shortcutId };
}

/**
 * Whether the reply of an agent quotes the message it answers. The shortcut only sends plain texts,
 * so a Mac that may have just that sends the reply without it.
 */
export function canQuoteInWhatsApp(): boolean {
  return isPageLinked() || !hasSendShortcut();
}

/** Picks how one part of a message goes out: a text by the shortcut, anything else in the window. */
export function pickWay(
  { session, to }: { readonly session: WhatsAppSession; readonly to: string },
  place: PlaceInWhatsApp,
  shortcutId: string | undefined,
): SendWay {
  if (shortcutId !== undefined) return { shortcutId, to };
  return { describeChat: () => describeWindowChat(session, place) };
}
