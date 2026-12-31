import type { WhatsAppSession } from "./whatsappFolder.ts";
import { findSendShortcut, hasSendShortcut } from "./whatsappShortcut.ts";
import { hadWindowAccess, hasWindowAccess } from "./whatsappWindow.ts";
import { describeWindowChat, type PlaceInWhatsApp, type WindowChat } from "./whatsappWindowChat.ts";

/** The shortcut the person added, and who it sends a text to. */
export interface ShortcutWay {
  readonly shortcutId: string;
  readonly to: string;
}

/** In WhatsApp's own window. */
export interface WindowWay {
  readonly describeChat: () => WindowChat;
}

export type SendWay = ShortcutWay | WindowWay;

/** What a message is made of, as far as that decides how it can be sent. */
interface MessageParts {
  readonly hasText: boolean;
  readonly hasFiles: boolean;
  readonly isAnswer: boolean;
}

/** What this Mac has to send with. */
export interface SendMeans {
  readonly mayUseWindow: boolean;
  readonly shortcutId?: string | undefined;
}

/**
 * Finds what there is to send a message with, or says what is missing. Everything can go through
 * WhatsApp's own window. A text goes out by the shortcut for those who added it, as that is
 * quicker.
 */
export async function findSendMeans(parts: MessageParts): Promise<SendMeans | string> {
  const { hasText, hasFiles, isAnswer } = parts;
  if (!hasText && !hasFiles) return "empty_message_body";
  const isForShortcut = hasText && !isAnswer;
  const [mayUseWindow, shortcutId] = await Promise.all([
    hasWindowAccess(),
    isForShortcut ? findSendShortcut() : undefined,
  ]);
  if ((hasFiles || isAnswer) && !mayUseWindow) return "whatsapp_no_access";
  if (!mayUseWindow && shortcutId === undefined) return "whatsapp_no_access";
  return { mayUseWindow, shortcutId };
}

/**
 * Whether the reply of an agent quotes the message it answers. The shortcut only sends plain texts,
 * so a Mac that may have just that sends the reply without it.
 */
export function canQuoteInWhatsApp(): boolean {
  return hadWindowAccess() || !hasSendShortcut();
}

/** Looks what this Mac can send with, which `canSendTexts` tells from then on. */
export async function lookAtSendMeans(): Promise<void> {
  await Promise.all([hasWindowAccess(), findSendShortcut()]);
}

/** Whether a text can go out from this Mac, as far as that was looked at. */
export function canSendTexts(): boolean {
  return hadWindowAccess() || hasSendShortcut();
}

/**
 * Picks how one part of a message goes out. Only a text can go by the shortcut. One that WhatsApp
 * got before may still stand in its box, which only the window can empty.
 */
export function pickWay(
  { session, to }: { readonly session: WhatsAppSession; readonly to: string },
  place: PlaceInWhatsApp,
  message: SendMeans & { readonly isPlainText: boolean; readonly wasHandedOver: boolean },
): SendWay {
  const { mayUseWindow, shortcutId, isPlainText, wasHandedOver } = message;
  const isForShortcut = isPlainText && (!wasHandedOver || !mayUseWindow);
  if (shortcutId !== undefined && isForShortcut) return { shortcutId, to };
  return { describeChat: () => describeWindowChat(session, place) };
}
