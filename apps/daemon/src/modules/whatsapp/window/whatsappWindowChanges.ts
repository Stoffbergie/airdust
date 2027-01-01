// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import { ChatEditRefusal } from "../../chat/messages/chatEditRefusal.ts";
import { toPlainEmoji } from "../../emoji/emojiLook.ts";
import type { WhatsAppSession } from "../whatsappFolder.ts";
import { isWhatsAppOpen, openWhatsAppHidden } from "./whatsappApp.ts";
import { WHATSAPP_REASONS } from "./whatsappReasons.ts";
import {
  FREE_INTERVAL_MS,
  FREE_WAIT_MS,
  isFreeLater,
  hasWindowAccess,
  runInWindow,
} from "./whatsappWindow.ts";
import {
  describeWindowChat,
  isUnreadThere,
  type PlaceInWhatsApp,
  readPlace,
  type WindowChat,
} from "./whatsappWindowChat.ts";
import type { WindowAnswer, WindowTask } from "./whatsappWindowTask.ts";

const LOOK_INTERVAL_MS = 400;
const LOOK_FOR_MS = 8000;

/** A message whose reaction changes, and the person's own reaction to it from then on. */
interface OwnReaction {
  readonly session: WhatsAppSession;
  readonly place: PlaceInWhatsApp & { readonly reachesId: string };
  readonly emoji: string;
  readonly isOn: boolean;
  /** Whether that is still allowed when its turn has come. */
  readonly mayReact: () => boolean;
  /** Whether the person picked nothing else for the message meanwhile. */
  readonly isWanted: () => boolean;
  /** Whether taking it back leaves another one the person has by now. */
  readonly keepsOthers: boolean;
}

export function refuse(reason: string): ChatEditRefusal {
  return new ChatEditRefusal({ message: WHATSAPP_REASONS[reason] ?? "" });
}

/** Whether WhatsApp has the reaction, or no longer has it when it was taken back. */
function isThere({ session, place, emoji, isOn }: OwnReaction): boolean {
  const message = readPlace(session, place).find(
    ({ externalId }) => externalId === place.reachesId,
  );
  if (message === undefined) return false;
  const own = message.reactions.filter(({ meReacted }) => meReacted);
  const isSame = own.some((reaction) => toPlainEmoji(reaction.emoji) === toPlainEmoji(emoji));
  return isSame === isOn;
}

/** Whether WhatsApp has stored it by now, as far as it can be read at this moment. */
function isStored(reaction: OwnReaction): boolean {
  try {
    return isThere(reaction);
  } catch {
    return false;
  }
}

/** Does something in WhatsApp's window, after waiting a while when that is not free. */
export async function runOnceFree(
  describeChat: () => WindowChat | undefined,
  task: WindowTask,
): Promise<WindowAnswer> {
  const deadline = Date.now() + FREE_WAIT_MS;
  for (;;) {
    const answer = await runInWindow(describeChat, task);
    const { reason, mayBeSent, isLeft } = answer;
    const isUntouched = !mayBeSent && isLeft !== true;
    const canWait = reason !== undefined && isUntouched && isFreeLater(reason);
    if (!canWait || Date.now() >= deadline) return answer;
    await NodeTimersPromises.setTimeout(FREE_INTERVAL_MS);
  }
}

/** Reacts in WhatsApp's window, after waiting a while when the person is using WhatsApp. */
async function reactWhenFree(reaction: OwnReaction): Promise<string | undefined> {
  const { session, place, emoji, isOn, mayReact, isWanted, keepsOthers } = reaction;
  const task = { kind: "react", messageId: place.reachesId, emoji, isOn } as const;
  let isGone = false;
  const describeWhenAllowed = () => {
    if (!mayReact() || !isWanted()) return undefined;
    isGone = !isOn && keepsOthers && isThere(reaction);
    return isGone ? undefined : describeWindowChat(session, place);
  };
  const { reason } = await runOnceFree(describeWhenAllowed, task);
  return isGone ? undefined : reason;
}

/**
 * Reacts to a message in WhatsApp's window, and waits until WhatsApp has stored it. Ends early when
 * the person wants something else by then.
 */
export async function reactInWhatsApp(reaction: OwnReaction): Promise<void> {
  if (!(await hasWindowAccess())) throw refuse("whatsapp_no_access");
  if (!(await openWhatsAppHidden())) throw refuse("whatsapp_closed");
  const reason = await reactWhenFree(reaction);
  if (reason !== undefined) throw refuse(reason);
  const deadline = Date.now() + LOOK_FOR_MS;
  while (reaction.isWanted() && !isStored(reaction)) {
    if (Date.now() >= deadline) throw refuse("whatsapp_not_taken");
    await NodeTimersPromises.setTimeout(LOOK_INTERVAL_MS);
  }
}

/** How far a chat was read, and whether others may still be told when its turn has come. */
interface ReadUpTo {
  readonly upToMs: number;
  readonly mayTell: () => boolean;
}

/**
 * Marks a chat read in WhatsApp's list, unless something arrived there that was not read yet. Never
 * opens WhatsApp, a window or the chat for that alone.
 */
export async function markReadInWhatsApp(
  session: WhatsAppSession,
  place: PlaceInWhatsApp,
  { upToMs, mayTell }: ReadUpTo,
): Promise<void> {
  if (place.known === undefined) return;
  if (!(await isWhatsAppOpen())) throw refuse("whatsapp_closed");
  if (!(await hasWindowAccess())) throw refuse("whatsapp_no_access");
  let isAlreadyRead = false;
  const describeWhenRead = () => {
    const chat = describeWindowChat(session, place);
    const hasUnread = chat.messages.some(({ sentAtMs }) => sentAtMs > upToMs);
    isAlreadyRead = !isUnreadThere(session, place);
    return mayTell() && !hasUnread && !isAlreadyRead ? chat : undefined;
  };
  const { reason } = await runInWindow(describeWhenRead, { kind: "read" });
  if (isAlreadyRead) return;
  if (reason !== undefined) throw refuse(reason);
}
