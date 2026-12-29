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

interface OwnReaction {
  readonly emoji: string;
  readonly key?: string | undefined;
}

/** A message that takes one reaction, while the person's last pick for it is not settled. */
interface OnlyReaction {
  lastPick: object | undefined;
  /** What the person's reaction was before, or is since a pick went through. */
  there: OwnReaction | undefined;
}

const onlyReactions = new Map<string, OnlyReaction>();

function showOnlyReaction(store: StoreDb, itemId: string, wanted: OwnReaction | undefined): void {
  const others = readChatReactions(store, itemId).filter(
    ({ meReacted, emoji }) => meReacted && emoji !== wanted?.emoji,
  );
  for (const other of others) setOwnChatReaction(store, itemId, { ...other, isOn: false });
  if (wanted !== undefined) setOwnChatReaction(store, itemId, { ...wanted, isOn: true });
}

interface ReactionPick {
  readonly itemId: string;
  readonly wanted: OwnReaction | undefined;
  readonly send: (isWanted: () => boolean) => Promise<void>;
  readonly onShown: () => void;
}

/** Changes the one reaction a message takes. A later pick ends one that still waits. */
async function pickOnlyReaction(store: StoreDb, pick: ReactionPick): Promise<void> {
  const { itemId, wanted, send, onShown } = pick;
  const readOwn = () => readChatReactions(store, itemId).find(({ meReacted }) => meReacted);
  const only = onlyReactions.get(itemId) ?? { lastPick: undefined, there: readOwn() };
  only.lastPick = pick;
  onlyReactions.set(itemId, only);
  const isWanted = () => only.lastPick === pick;
  const show = (reaction: OwnReaction | undefined) => {
    showOnlyReaction(store, itemId, reaction);
    onShown();
  };
  const showAgain = () => {
    only.there = readOwn();
    showOnlyReaction(store, itemId, wanted);
  };
  show(wanted);
  try {
    await whileReactionWaits(itemId, { change: () => send(isWanted), showAgain });
    if (isWanted()) only.there = wanted;
  } catch (err) {
    if (isWanted()) throw err;
  } finally {
    if (isWanted()) {
      onlyReactions.delete(itemId);
      show(only.there);
    }
  }
}

/**
 * Adds or removes the person's reaction. It shows here at once, and once everything is answered it
 * shows what the chat app took.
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
  const send = async (isWanted?: () => boolean) => {
    const { driver: current, listed, externalId } = findChatChangeTarget(store, itemId, WORDS);
    await current.setReaction(toConversationRef(listed), externalId, { key, isOn, isWanted });
  };
  const show = (isShown: boolean) => {
    setOwnChatReaction(store, itemId, { emoji, key, isOn: isShown });
    onShown();
  };
  try {
    if (driver.takesOneReaction === true) {
      const wanted = isOn ? { emoji, key } : undefined;
      await pickOnlyReaction(store, { itemId, wanted, send, onShown });
      return;
    }
    show(isOn);
    await sendInOrder(`${itemId}:${emoji}`, { isOn, send, onSettled: show });
  } catch (err) {
    throw toChatChangeError(store, err, WORDS);
  }
}
