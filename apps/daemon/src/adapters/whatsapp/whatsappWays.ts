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
  /** Sends a text when the window cannot be used, such as while the Mac is locked. */
  readonly shortcut?: ShortcutWay | undefined;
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
 * Finds what there is to send a message with, or says what is missing. Everything goes through
 * WhatsApp's own window. A text can go out by the shortcut too, for those who added it.
 */
export async function findSendMeans(parts: MessageParts): Promise<SendMeans | string> {
  const { hasText, hasFiles, isAnswer } = parts;
  if (!hasText && !hasFiles) return "empty_message_body";
  const mayUseWindow = await hasWindowAccess();
  if ((hasFiles || isAnswer) && !mayUseWindow) return "whatsapp_no_access";
  if (!hasText || isAnswer) return { mayUseWindow };
  const shortcutId = await findSendShortcut();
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

/** Picks how one part of a message goes out, where only a text can go by the shortcut. */
export function pickWay(
  { session, to }: { readonly session: WhatsAppSession; readonly to: string },
  place: PlaceInWhatsApp,
  { mayUseWindow, shortcutId }: SendMeans,
): SendWay {
  const shortcut = shortcutId === undefined ? undefined : { shortcutId, to };
  if (shortcut !== undefined && !mayUseWindow) return shortcut;
  return { describeChat: () => describeWindowChat(session, place), shortcut };
}
