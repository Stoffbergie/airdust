import type { WhatsAppSession } from "./whatsappFolder.ts";
import { hasPageJustFailed, isPageLinked } from "./whatsappPage.ts";
import { findSendShortcut, hasSendShortcut } from "./whatsappShortcut.ts";
import { mayUseWindows } from "./whatsappWindow.ts";
import { describeWindowChat, type PlaceInWhatsApp, type WindowChat } from "./whatsappWindowChat.ts";

/** The shortcut the person added, and who it sends a text to. */
export interface ShortcutWay {
  readonly shortcutId: string;
  readonly to: string;
}

/** On the linked page or in WhatsApp's own window, with the shortcut for when that cannot be done. */
export interface WindowWay {
  readonly describeChat: () => WindowChat;
  readonly otherwise?: ShortcutWay | undefined;
}

export type SendWay = ShortcutWay | WindowWay;

/** What a message is made of, as far as that decides how it can be sent. */
interface MessageParts {
  readonly hasText: boolean;
  readonly hasFiles: boolean;
  readonly isAnswer: boolean;
}

/**
 * Finds what is needed to send a message, or says what is missing. A text goes out on the linked
 * page, or by the shortcut the person added. Files and answers go there too, or through WhatsApp's
 * own window.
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

/**
 * Picks how one part of a message goes out. A text goes by the shortcut when there is no linked
 * page or it just did not load, or when the chat has no messages yet, by which the page would know
 * it.
 */
export function pickWay(
  { session, to }: { readonly session: WhatsAppSession; readonly to: string },
  place: PlaceInWhatsApp,
  shortcutId: string | undefined,
): SendWay {
  const shortcut = shortcutId === undefined ? undefined : { shortcutId, to };
  const isForPage = isPageLinked() && !hasPageJustFailed() && place.known !== undefined;
  if (shortcut !== undefined && !isForPage) return shortcut;
  return { describeChat: () => describeWindowChat(session, place), otherwise: shortcut };
}
