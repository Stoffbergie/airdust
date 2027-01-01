import type { StoreDb } from "../../../store/StoreDb.ts";
import { forgetEmojiCount } from "../../emoji/store/mostUsedEmoji.ts";
import {
  type AgentReaction,
  cancelQueuedReactions,
  readQueuedReaction,
} from "../../outbox/chat/agentReaction.ts";
import type { OutboxDeliveryOutcome, PacedOutboxRow } from "../../outbox/outboxPolicy.ts";
import type { SendCheck } from "../../outbox/sendPermission.ts";
import { SELF_PERSON } from "../../people/store/personPictures.ts";
import {
  type ChatChangeWords,
  findChatChangeTarget,
  toChatChangeError,
  toNotAllowedError,
} from "../messages/chatChange.ts";
import {
  classifyChatSendError,
  classifyChatSendStatus,
  classifyUnsentError,
  isChatUnsentError,
} from "../messages/chatSendFailure.ts";
import { toConversationRef } from "../reading/chatReading.ts";
import {
  type ReactionName,
  readChatReactions,
  setOwnChatReaction,
  whileReactionWaits,
} from "../store/messages/storedReactions.ts";
import { classifyChatProblem, readRetryAfterMs } from "../sync/chatProblem.ts";

const WORDS: ChatChangeWords = {
  sendingIsOff: "Turn on sending to react to messages.",
  notDone: "The reaction was not saved.",
  mayNotBeDone: "The reaction may not have been saved. The connection was lost.",
};

const PICKED_ANOTHER = "You picked another reaction for this message meanwhile.";

interface UnansweredReaction {
  newestChange: Promise<void>;
  isOnThere: boolean;
}

/** The reactions with a change that Teams or Slack has not answered yet, and what they have. */
const unanswered = new Map<string, UnansweredReaction>();

interface ReactionChange {
  readonly wasOn: boolean;
  readonly isOn: boolean;
  readonly send: () => Promise<void>;
  readonly onSettled: (isOnThere: boolean) => void;
}

/** Sends the changes of one reaction in the order they were made. The last one settles it. */
async function sendInOrder(changeKey: string, change: ReactionChange): Promise<void> {
  const { wasOn, isOn, send, onSettled } = change;
  const reaction = unanswered.get(changeKey) ?? {
    newestChange: Promise.resolve(),
    isOnThere: wasOn,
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

/** A message that takes one reaction, while the person's last pick for it is not settled. */
interface OnlyReaction {
  lastPick: object | undefined;
  /** What the person's reaction was before, or is since a pick went through. */
  there: ReactionName | undefined;
}

const onlyReactions = new Map<string, OnlyReaction>();

function showOnlyReaction(store: StoreDb, itemId: string, wanted: ReactionName | undefined): void {
  const others = readChatReactions(store, itemId).filter(
    ({ meReacted, emoji }) => meReacted && emoji !== wanted?.emoji,
  );
  for (const other of others) setOwnChatReaction(store, itemId, { ...other, isOn: false });
  if (wanted !== undefined) setOwnChatReaction(store, itemId, { ...wanted, isOn: true });
}

interface ReactionPick {
  readonly itemId: string;
  readonly wanted: ReactionName | undefined;
  readonly send: (isWanted: () => boolean) => Promise<void>;
  readonly onShown: () => void;
}

/**
 * Changes the one reaction a message takes. A later pick ends one that still waits. Tells whether
 * this was still the last pick when it was done.
 */
async function pickOnlyReaction(store: StoreDb, pick: ReactionPick): Promise<boolean> {
  const { itemId, wanted, send, onShown } = pick;
  const readOwn = () => readChatReactions(store, itemId).find(({ meReacted }) => meReacted);
  const only = onlyReactions.get(itemId) ?? { lastPick: undefined, there: readOwn() };
  only.lastPick = pick;
  onlyReactions.set(itemId, only);
  const isWanted = () => only.lastPick === pick;
  const show = (reaction: ReactionName | undefined) => {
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
    return isWanted();
  } catch (err) {
    if (isWanted()) throw err;
    return false;
  } finally {
    if (isWanted()) {
      onlyReactions.delete(itemId);
      show(only.there);
    }
  }
}

interface OnlyReactionChange
  extends ReactionName, Pick<ReactionPick, "itemId" | "send" | "onShown"> {
  readonly isOn: boolean;
  readonly keepsOthers?: boolean | undefined;
}

/**
 * Adds or takes back the reaction of a message that takes one. When others are kept, taking one
 * back gives way to another that the person picked and that is still on its way.
 */
async function changeOnlyReaction(store: StoreDb, change: OnlyReactionChange): Promise<boolean> {
  const { itemId, emoji, key, isOn, keepsOthers, send, onShown } = change;
  if (isOn) return pickOnlyReaction(store, { itemId, wanted: { emoji, key }, send, onShown });
  const other = readChatReactions(store, itemId).find(
    (shown) => shown.meReacted && shown.emoji !== emoji,
  );
  const isOtherOnItsWay = other !== undefined && onlyReactions.has(itemId);
  if (keepsOthers === true && isOtherOnItsWay) return false;
  return pickOnlyReaction(store, { itemId, wanted: other, send, onShown });
}

/** Finds a reaction on a message by its emoji, or else by what the chat app calls it. */
function findShownReaction(store: StoreDb, itemId: string, { emoji, key }: ReactionName) {
  const reactions = readChatReactions(store, itemId);
  return (
    reactions.find((shown) => shown.emoji === emoji) ??
    reactions.find((shown) => shown.key !== undefined && shown.key === key)
  );
}

/**
 * Adds or removes the person's reaction, or does the opposite of what is there. It shows here at
 * once, and once everything is answered it shows what the chat app took. What is shown can be from
 * a change that never went out, so this asks the chat app. Tells whether it was still wanted when
 * it was done.
 */
async function setProviderReaction(
  store: StoreDb,
  target: ReactionName & {
    readonly itemId: string;
    readonly isOn?: boolean;
    readonly keepsOthers?: boolean;
    readonly beforeAttempt?: () => void;
  },
  onShown: () => void,
): Promise<boolean> {
  const { itemId, keepsOthers, beforeAttempt } = target;
  const { driver } = findChatChangeTarget(store, itemId, WORDS);
  const knownKey = driver.reactionKeyOf(target.emoji);
  const existing = findShownReaction(store, itemId, { emoji: target.emoji, key: knownKey });
  const emoji = existing?.emoji ?? target.emoji;
  const key = existing?.key ?? target.key ?? knownKey;
  if (key === undefined) throw toNotAllowedError(WORDS);
  const isThere = existing?.meReacted === true;
  const isOn = target.isOn ?? !isThere;
  const isOnly = driver.takesOneReaction === true;
  const send = async (isWanted?: () => boolean) => {
    const { driver: current, listed, externalId } = findChatChangeTarget(store, itemId, WORDS);
    await current.setReaction(toConversationRef(listed), externalId, {
      key,
      isOn,
      isWanted,
      keepsOthers,
      beforeAttempt,
    });
  };
  const show = (isShown: boolean) => {
    const atMs = existing?.times?.[SELF_PERSON];
    setOwnChatReaction(store, itemId, { emoji, key, isOn: isShown, atMs });
    onShown();
  };
  try {
    if (isOnly) {
      const change = { itemId, emoji, key, isOn, keepsOthers, send, onShown };
      return await changeOnlyReaction(store, change);
    }
    show(isOn);
    await sendInOrder(`${itemId}:${emoji}`, { wasOn: isThere, isOn, send, onSettled: show });
    return true;
  } catch (err) {
    throw toChatChangeError(store, err, WORDS);
  }
}

/**
 * Does the opposite of the person's reaction that is there. What a connection has queued is dropped
 * again after it, as one that was being sent can be queued again.
 */
export async function toggleOwnReaction(
  store: StoreDb,
  target: { readonly itemId: string; readonly emoji: string },
  onShown: () => void,
): Promise<void> {
  cancelQueuedReactions(store, target.itemId, target.emoji);
  try {
    await setProviderReaction(store, target, onShown);
    cancelQueuedReactions(store, target.itemId, target.emoji);
  } finally {
    forgetEmojiCount(store.db, target.itemId);
  }
}

/**
 * Tells why a reaction did not get there. Adding it once more is safe, so one that got no answer
 * counts as not there. One that the app does not take is not tried again.
 */
function describeUnsentReaction(err: unknown, isOn: boolean): OutboxDeliveryOutcome {
  const reason = err instanceof Error ? err.message : WORDS.notDone;
  const cause = err instanceof Error ? err.cause : undefined;
  const problem = classifyChatProblem(cause);
  if (problem === "signed_out") return { status: "failed", reason: "error:signed_out" };
  if (problem === "rate_limited") return classifyChatSendStatus(429, readRetryAfterMs(cause));
  const outcome = isChatUnsentError(cause)
    ? classifyUnsentError(cause.cause)
    : classifyChatSendError(cause);
  if (outcome.status === "failed") return outcome;
  const gotNoAnswer = cause !== undefined && problem === "unreachable";
  return { status: "failed", reason: isOn && gotNoAnswer ? "error:not_arrived" : reason };
}

/**
 * Adds or takes back the reaction in the outbox. Signing in can take a while, so whether it may go
 * out is asked again right before it does.
 */
async function sendAgentReaction(
  store: StoreDb,
  reaction: AgentReaction,
  findRefusal: SendCheck,
): Promise<OutboxDeliveryOutcome> {
  let refusal: string | undefined;
  const beforeAttempt = () => {
    refusal = findRefusal();
    if (refusal !== undefined) throw new Error(refusal);
  };
  try {
    beforeAttempt();
    const change = { ...reaction, keepsOthers: true, beforeAttempt };
    const wasWanted = await setProviderReaction(store, change, () => store.bumpRevision());
    if (!wasWanted) return { status: "failed", reason: PICKED_ANOTHER };
    forgetEmojiCount(store.db, reaction.itemId);
    return { status: "confirmed", providerRef: "reaction:changed" };
  } catch (err) {
    return refusal === undefined
      ? describeUnsentReaction(err, reaction.isOn)
      : { status: "failed", reason: refusal };
  }
}

/** Sends the reaction in the outbox. Nothing when a message goes out instead. */
export function sendQueuedReaction(
  store: StoreDb,
  { payload, takeTurn }: PacedOutboxRow,
  findRefusal: SendCheck,
): Promise<OutboxDeliveryOutcome> | undefined {
  const reaction = readQueuedReaction(payload);
  if (reaction === undefined) return undefined;
  const send = async () => (await takeTurn?.()) ?? sendAgentReaction(store, reaction, findRefusal);
  return send();
}
