import {
  readChatReactions,
  setOwnChatReaction,
  whileReactionWaits,
} from "../store/chatReactions.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  type ChatChangeWords,
  findChatChangeTarget,
  toChatChangeError,
  toNotAllowedError,
} from "./chatChange.ts";
import { toConversationRef } from "./chatReading.ts";

const WORDS: ChatChangeWords = {
  sendingIsOff: "Turn on sending to react to messages.",
  notDone: "The reaction was not saved.",
  mayNotBeDone: "The reaction may not have been saved. The connection was lost.",
};

interface UnansweredReaction {
  newestChange: Promise<void>;
  isOnThere: boolean;
}

/** The reactions with a change that Teams or Slack has not answered yet, and what they have. */
const unanswered = new Map<string, UnansweredReaction>();

/** The reaction the person picked last on a message that takes only one, until it is settled. */
const pickedLast = new Map<string, string>();

interface ReactionChange {
  readonly isOn: boolean;
  readonly send: () => Promise<void>;
  readonly onSettled: (isOnThere: boolean) => void;
}

/** Sends the changes of one reaction in the order they were made. The last one settles it. */
async function sendInOrder(changeKey: string, change: ReactionChange): Promise<void> {
  const { isOn, send, onSettled } = change;
  const reaction = unanswered.get(changeKey) ?? {
    newestChange: Promise.resolve(),
    isOnThere: !isOn,
  };
  const sent = reaction.newestChange
    .catch(() => undefined)
    .then(send)
    .then(() => {
      reaction.isOnThere = isOn;
    });
  reaction.newestChange = sent;
  unanswered.set(changeKey, reaction);
  try {
    await sent;
  } finally {
    if (reaction.newestChange === sent) {
      unanswered.delete(changeKey);
      onSettled(reaction.isOnThere);
    }
  }
}

/**
 * Adds or removes the person's reaction. It shows here at once, and once everything is answered it
 * shows what Teams or Slack took.
 */
export async function toggleProviderReaction(
  store: StoreDb,
  target: { readonly itemId: string; readonly emoji: string },
  onShown: () => void,
): Promise<void> {
  const { itemId } = target;
  const { driver } = findChatChangeTarget(store, itemId, WORDS);
  const knownKey = driver.reactionKeyOf(target.emoji);
  const reactions = readChatReactions(store, itemId);
  const existing =
    reactions.find((reaction) => reaction.emoji === target.emoji) ??
    reactions.find((reaction) => reaction.key !== undefined && reaction.key === knownKey);
  const emoji = existing?.emoji ?? target.emoji;
  const key = existing?.key ?? knownKey;
  if (key === undefined) throw toNotAllowedError(WORDS);
  const isOn = existing?.meReacted !== true;
  const takesOne = driver.takesOneReaction === true;
  const replaced = reactions.filter(
    (reaction) => isOn && takesOne && reaction.meReacted && reaction !== existing,
  );
  const show = (isShown: boolean) => {
    setOwnChatReaction(store, itemId, { emoji, key, isOn: isShown });
    const others = readChatReactions(store, itemId).filter(
      (reaction) => takesOne && reaction.meReacted && reaction.emoji !== emoji,
    );
    if (isShown) {
      for (const other of others) setOwnChatReaction(store, itemId, { ...other, isOn: false });
    } else if (others.length === 0) {
      for (const other of replaced) setOwnChatReaction(store, itemId, { ...other, isOn: true });
    }
    onShown();
  };
  const settle = (isOnThere: boolean) => {
    if (takesOne && pickedLast.get(itemId) !== emoji) return;
    pickedLast.delete(itemId);
    show(isOnThere);
  };
  if (takesOne) pickedLast.set(itemId, emoji);
  show(isOn);
  try {
    const send = async () => {
      const { driver: current, listed, externalId } = findChatChangeTarget(store, itemId, WORDS);
      await current.setReaction(toConversationRef(listed), externalId, { key, isOn });
    };
    await whileReactionWaits(itemId, () =>
      sendInOrder(`${itemId}:${emoji}`, { isOn, send, onSettled: settle }),
    );
  } catch (err) {
    throw toChatChangeError(store, err, WORDS);
  }
}
