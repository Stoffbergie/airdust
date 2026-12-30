import {
  type AgentReaction,
  ALREADY_SO,
  cancelQueuedReactions,
  claimReaction,
  isReactionOfDraft,
  readQueuedReaction,
} from "../outbox/agentReaction.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "../outbox/outboxPolicy.ts";
import type { SendCheck } from "../outbox/sendPermission.ts";
import {
  type ReactionName,
  readChatReactions,
  setOwnChatReaction,
  whileReactionWaits,
} from "../store/chatReactions.ts";
import { forgetEmojiCount } from "../store/mostUsedEmoji.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  type ChatChangeWords,
  findChatChangeTarget,
  toChatChangeError,
  toNotAllowedError,
} from "./chatChange.ts";
import { classifyChatProblem } from "./chatProblem.ts";
import { toConversationRef } from "./chatReading.ts";
import {
  classifyChatSendError,
  classifyUnsentError,
  isChatUnsentError,
} from "./chatSendFailure.ts";

const NOT_ITS_OWN = "This reaction was not put there by the same connection.";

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

/** Changes the one reaction a message takes. A later pick ends one that still waits. */
async function pickOnlyReaction(store: StoreDb, pick: ReactionPick): Promise<void> {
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
 * Adds or removes the person's reaction, or does the opposite of what is there. It shows here at
 * once, and once everything is answered it shows what the chat app took. What is shown can be from
 * a change that never went out, so this always asks the chat app. Returns whether it changed
 * anything.
 */
async function setProviderReaction(
  store: StoreDb,
  target: ReactionName & {
    readonly itemId: string;
    readonly isOn?: boolean;
    readonly beforeAttempt?: () => void;
  },
  onShown: () => void,
): Promise<boolean> {
  const { itemId, beforeAttempt } = target;
  const { driver } = findChatChangeTarget(store, itemId, WORDS);
  const knownKey = driver.reactionKeyOf(target.emoji);
  const reactions = readChatReactions(store, itemId);
  const existing =
    reactions.find((reaction) => reaction.emoji === target.emoji) ??
    reactions.find((reaction) => reaction.key !== undefined && reaction.key === knownKey);
  const emoji = existing?.emoji ?? target.emoji;
  const key = existing?.key ?? target.key ?? knownKey;
  if (key === undefined) throw toNotAllowedError(WORDS);
  const isThere = existing?.meReacted === true;
  const isOn = target.isOn ?? !isThere;
  let isChanged = isOn !== isThere;
  const onAlreadySo = () => {
    isChanged = false;
  };
  const send = async (isWanted?: () => boolean) => {
    const { driver: current, listed, externalId } = findChatChangeTarget(store, itemId, WORDS);
    await current.setReaction(toConversationRef(listed), externalId, {
      key,
      isOn,
      isWanted,
      beforeAttempt,
      onAlreadySo,
    });
  };
  const show = (isShown: boolean) => {
    setOwnChatReaction(store, itemId, { emoji, key, isOn: isShown });
    onShown();
  };
  try {
    if (driver.takesOneReaction === true) {
      const wanted = isOn ? { emoji, key } : undefined;
      await pickOnlyReaction(store, { itemId, wanted, send, onShown });
      return isChanged;
    }
    show(isOn);
    await sendInOrder(`${itemId}:${emoji}`, { wasOn: isThere, isOn, send, onSettled: show });
    return isChanged;
  } catch (err) {
    throw toChatChangeError(store, err, WORDS);
  }
}

/**
 * Does the opposite of the person's reaction that is there, which is theirs from then on. What a
 * connection has queued is dropped again after it, as one that was being sent can be queued again.
 */
export async function toggleOwnReaction(
  store: StoreDb,
  target: { readonly itemId: string; readonly emoji: string },
  onShown: () => void,
): Promise<void> {
  cancelQueuedReactions(store, target.itemId, target.emoji);
  try {
    await setProviderReaction(store, target, onShown);
    claimReaction(store, target.itemId, target.emoji);
    cancelQueuedReactions(store, target.itemId, target.emoji);
  } finally {
    forgetEmojiCount(store.db, target.itemId);
  }
}

/** Tells why a reaction did not get there. Trying again is safe, so none is left in doubt. */
function describeUnsentReaction(err: unknown): OutboxDeliveryOutcome {
  const reason = err instanceof Error ? err.message : WORDS.notDone;
  const cause = err instanceof Error ? err.cause : undefined;
  if (classifyChatProblem(cause) === "signed_out") {
    return { status: "failed", reason: "error:signed_out" };
  }
  const outcome = isChatUnsentError(cause)
    ? classifyUnsentError(cause.cause)
    : classifyChatSendError(cause);
  return outcome.status === "failed" ? outcome : { status: "failed", reason };
}

/**
 * Adds or takes back the reaction in the outbox. Signing in can take a while, so whether it may go
 * out is asked again right before it does.
 */
async function sendAgentReaction(
  store: StoreDb,
  { reaction, draftId }: { readonly reaction: AgentReaction; readonly draftId: unknown },
  findRefusal: SendCheck,
): Promise<OutboxDeliveryOutcome> {
  let refusal: string | undefined;
  const beforeAttempt = () => {
    const isOthers = !reaction.isOn && !isReactionOfDraft(store, String(draftId), reaction);
    refusal = findRefusal() ?? (isOthers ? NOT_ITS_OWN : undefined);
    if (refusal !== undefined) throw new Error(refusal);
  };
  try {
    beforeAttempt();
    const change = { ...reaction, beforeAttempt };
    const isChanged = await setProviderReaction(store, change, () => store.bumpRevision());
    forgetEmojiCount(store.db, reaction.itemId);
    return { status: "confirmed", providerRef: isChanged ? "reaction:changed" : ALREADY_SO };
  } catch (err) {
    return refusal === undefined
      ? describeUnsentReaction(err)
      : { status: "failed", reason: refusal };
  }
}

/** Sends the reaction in the outbox. Nothing when a message goes out instead. */
export function sendQueuedReaction(
  store: StoreDb,
  { payload }: ClaimedOutboxRow,
  findRefusal: SendCheck,
): Promise<OutboxDeliveryOutcome> | undefined {
  const reaction = readQueuedReaction(payload);
  return (
    reaction && sendAgentReaction(store, { reaction, draftId: payload["draftId"] }, findRefusal)
  );
}
