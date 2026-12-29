// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import { ChatEditRefusal } from "../chatEditRefusal.ts";
import { isWhatsAppOpen, openWhatsAppHidden } from "./whatsappApp.ts";
import type { WhatsAppSession } from "./whatsappFolder.ts";
import { WHATSAPP_REASONS } from "./whatsappReasons.ts";
import {
  FREE_INTERVAL_MS,
  FREE_WAIT_MS,
  isFreeLater,
  mayUseWindows,
  runInWindow,
} from "./whatsappWindow.ts";
import { describeWindowChat, type PlaceInWhatsApp, readPlace } from "./whatsappWindowChat.ts";

const LOOK_INTERVAL_MS = 400;
const LOOK_FOR_MS = 8000;
/** The sign that asks for the coloured look of an emoji. */
const EMOJI_LOOK = "\u{fe0f}";

/** A message whose reaction changes, and the person's own reaction to it from then on. */
interface OwnReaction {
  readonly session: WhatsAppSession;
  readonly place: PlaceInWhatsApp & { readonly reachesId: string };
  readonly emoji: string;
  readonly isOn: boolean;
  /** Whether that is still allowed when its turn has come. */
  readonly mayReact: () => boolean;
}

function refuse(reason: string): ChatEditRefusal {
  return new ChatEditRefusal({ message: WHATSAPP_REASONS[reason] ?? "" });
}

function hasReaction({ session, place, emoji }: OwnReaction): boolean {
  const toPlain = (value: string) => value.replaceAll(EMOJI_LOOK, "");
  const message = readPlace(session, place).find(
    ({ externalId }) => externalId === place.reachesId,
  );
  const own = message?.reactions.filter(({ meReacted }) => meReacted) ?? [];
  return own.some((reaction) => toPlain(reaction.emoji) === toPlain(emoji));
}

/** Whether WhatsApp has stored it by now, as far as it can be read at this moment. */
function isStored(reaction: OwnReaction): boolean {
  try {
    return hasReaction(reaction) === reaction.isOn;
  } catch {
    return false;
  }
}

/** The newest reaction to each message that is not done yet. WhatsApp takes one per message. */
const newestReactions = new Map<string, OwnReaction>();

function isReplaced(reaction: OwnReaction): boolean {
  return newestReactions.get(reaction.place.reachesId) !== reaction;
}

/** Reacts in WhatsApp's window, after waiting a while when the person is using WhatsApp. */
async function reactWhenFree(reaction: OwnReaction): Promise<string | undefined> {
  const { session, place, emoji, isOn, mayReact } = reaction;
  const task = { kind: "react", messageId: place.reachesId, emoji, isOn } as const;
  const describeWhenAllowed = () => (mayReact() ? describeWindowChat(session, place) : undefined);
  const deadline = Date.now() + FREE_WAIT_MS;
  for (;;) {
    if (isReplaced(reaction)) return undefined;
    const { reason } = await runInWindow(describeWhenAllowed, task);
    const canWait = reason !== undefined && isFreeLater(reason) && Date.now() < deadline;
    if (!canWait) return reason;
    await NodeTimersPromises.setTimeout(FREE_INTERVAL_MS);
  }
}

async function reactAndLook(reaction: OwnReaction): Promise<void> {
  if (!(await mayUseWindows())) throw refuse("whatsapp_no_access");
  if (!(await openWhatsAppHidden())) throw refuse("whatsapp_closed");
  const reason = await reactWhenFree(reaction);
  if (reason !== undefined) throw refuse(reason);
  const deadline = Date.now() + LOOK_FOR_MS;
  while (!isReplaced(reaction) && !isStored(reaction)) {
    if (Date.now() >= deadline) throw refuse("whatsapp_not_taken");
    await NodeTimersPromises.setTimeout(LOOK_INTERVAL_MS);
  }
}

/**
 * Reacts to a message in WhatsApp's window, and waits until WhatsApp has stored it. Ends early when
 * the person picks another reaction for the message meanwhile.
 */
export async function reactInWhatsApp(reaction: OwnReaction): Promise<void> {
  const { reachesId } = reaction.place;
  newestReactions.set(reachesId, reaction);
  try {
    await reactAndLook(reaction);
  } finally {
    if (!isReplaced(reaction)) newestReactions.delete(reachesId);
  }
}

/** How far a chat was read, and whether others may still be told when its turn has come. */
interface ReadUpTo {
  readonly upToMs: number;
  readonly mayTell: () => boolean;
}

/**
 * Marks a chat read in WhatsApp's window, unless something arrived there that was not read yet.
 * Never opens WhatsApp or a window for that alone.
 */
export async function markReadInWhatsApp(
  session: WhatsAppSession,
  place: PlaceInWhatsApp,
  { upToMs, mayTell }: ReadUpTo,
): Promise<void> {
  if (place.known === undefined) return;
  if (!(await isWhatsAppOpen())) throw refuse("whatsapp_closed");
  if (!(await mayUseWindows())) throw refuse("whatsapp_no_access");
  const describeWhenRead = () => {
    const chat = describeWindowChat(session, place);
    const hasUnread = chat.messages.some(({ sentAtMs }) => sentAtMs > upToMs);
    return mayTell() && !hasUnread ? chat : undefined;
  };
  const { reason } = await runInWindow(describeWhenRead, { kind: "read" });
  if (reason !== undefined) throw refuse(reason);
}
