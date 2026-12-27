import { readChatReactions, setOwnChatReaction } from "../store/chatReactions.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { isChatContainerActive } from "./chatContainerStore.ts";
import { findReachableChatConversation } from "./chatOpenedConversations.ts";
import { type ChatProblemKind, classifyChatProblem } from "./chatProblem.ts";
import { findUsableConversation, toConversationRef } from "./chatReading.ts";
import { classifyChatSendError } from "./chatSendFailure.ts";
import { isSlackSessionUnlocked } from "./slack/slackSessionReader.ts";
import { isTeamsSessionUnlocked } from "./teams/tokenStore.ts";

const FAILURES: Record<ChatProblemKind, string> = {
  denied: "The reaction was not saved. The sign-in could not be read.",
  signed_out: "The reaction was not saved. The sign-in has expired.",
  rate_limited: "The reaction was not saved. Try again in a minute.",
  unreachable: "The reaction was not saved. There is no connection.",
  refused: "The reaction was not saved. It is not allowed on this message.",
};

const SENDING_IS_OFF = "Turn on sending to react to messages.";
const CHANNEL_IS_OFF = "The reaction was not saved. This chat is turned off in Settings.";
const MAY_NOT_BE_SAVED = "The reaction may not have been saved. The connection was lost.";

/** Tells a reaction that was certainly not saved from one whose answer got lost. */
function describeReactionFailure(err: unknown): string {
  const problem = classifyChatProblem(err);
  const mayBeSaved = problem === "unreachable" && classifyChatSendError(err).status === "uncertain";
  return mayBeSaved ? MAY_NOT_BE_SAVED : FAILURES[problem];
}

function describeUnreachableConversation(containerId: string): string {
  if (findReachableChatConversation(containerId) !== undefined) return FAILURES.rate_limited;
  const isUnlocked = containerId.startsWith("teams:")
    ? isTeamsSessionUnlocked()
    : isSlackSessionUnlocked();
  return isUnlocked ? FAILURES.unreachable : FAILURES.denied;
}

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

/** Finds where a message can be reacted to, as long as sending, its account, and channel are on. */
function findReactionTarget(store: StoreDb, itemId: string) {
  if (!store.allowSend) throw new Error(SENDING_IS_OFF);
  const message = sqlGet<{
    readonly account_id: string;
    readonly container_id: string;
    readonly external_id: string;
  }>(
    store.db,
    `SELECT account_id, container_id, external_id FROM items
     WHERE id = ? AND id NOT LIKE 'msg-local-%'`,
    itemId,
  );
  if (message === undefined) throw new Error(FAILURES.unreachable);
  if (!isChatContainerActive(store, message.account_id, message.container_id)) {
    throw new Error(CHANNEL_IS_OFF);
  }
  const conversation = findUsableConversation(message.container_id, store);
  if (conversation === undefined) {
    throw new Error(describeUnreachableConversation(message.container_id));
  }
  return { ...conversation, externalId: message.external_id };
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
  const { driver } = findReactionTarget(store, itemId);
  const knownKey = driver.reactionKeyOf(target.emoji);
  const reactions = readChatReactions(store, itemId);
  const existing =
    reactions.find((reaction) => reaction.emoji === target.emoji) ??
    reactions.find((reaction) => reaction.key !== undefined && reaction.key === knownKey);
  const emoji = existing?.emoji ?? target.emoji;
  const key = existing?.key ?? knownKey;
  if (key === undefined) throw new Error(FAILURES.refused);
  const isOn = existing?.meReacted !== true;
  const show = (isShown: boolean) => {
    setOwnChatReaction(store, itemId, { emoji, key, isOn: isShown });
    onShown();
  };
  show(isOn);
  try {
    await sendInOrder(`${itemId}:${emoji}`, {
      isOn,
      send: async () => {
        const { driver: current, listed, externalId } = findReactionTarget(store, itemId);
        await current.setReaction(toConversationRef(listed), externalId, { key, isOn });
      },
      onSettled: show,
    });
  } catch (err) {
    if (!store.allowSend) throw new Error(SENDING_IS_OFF, { cause: err });
    if (err instanceof Error && err.message === CHANNEL_IS_OFF) throw err;
    throw new Error(describeReactionFailure(err), { cause: err });
  }
}
