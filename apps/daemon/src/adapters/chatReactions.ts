import { readChatReactions, setOwnChatReaction } from "../store/chatReactions.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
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

/** Adds or removes the person's reaction in Teams or Slack, and shows it here once that worked. */
export async function toggleProviderReaction(
  store: StoreDb,
  target: { readonly itemId: string; readonly emoji: string },
): Promise<void> {
  const { itemId, emoji } = target;
  if (!store.allowSend) throw new Error(SENDING_IS_OFF);
  const message = sqlGet<{ readonly container_id: string; readonly external_id: string }>(
    store.db,
    `SELECT i.container_id, i.external_id FROM items i
     JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
     WHERE i.id = ? AND i.id NOT LIKE 'msg-local-%'`,
    itemId,
  );
  if (message === undefined) throw new Error(FAILURES.unreachable);
  const conversation = findUsableConversation(message.container_id);
  if (conversation === undefined) {
    throw new Error(describeUnreachableConversation(message.container_id));
  }
  const { driver, listed } = conversation;
  const existing = readChatReactions(store, itemId).find((reaction) => reaction.emoji === emoji);
  const key = existing?.key ?? driver.reactionKeyOf(emoji);
  if (key === undefined) throw new Error(FAILURES.refused);
  const isOn = existing?.meReacted !== true;
  try {
    await driver.setReaction(toConversationRef(listed), message.external_id, { key, isOn });
  } catch (err) {
    if (!store.allowSend) throw new Error(SENDING_IS_OFF, { cause: err });
    throw new Error(describeReactionFailure(err), { cause: err });
  }
  setOwnChatReaction(store, itemId, { emoji, key, isOn });
}
