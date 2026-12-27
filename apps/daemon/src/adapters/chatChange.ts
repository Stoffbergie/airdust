import { Schema } from "effect";

import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { isChatContainerActive } from "./chatContainerStore.ts";
import {
  findReachableChatConversation,
  type ReachableChatConversation,
} from "./chatOpenedConversations.ts";
import { type ChatProblemKind, classifyChatProblem } from "./chatProblem.ts";
import { findUsableConversation } from "./chatReading.ts";
import { classifyChatSendError } from "./chatSendFailure.ts";
import { isSlackSessionUnlocked } from "./slack/slackSessionReader.ts";
import { isTeamsSessionUnlocked } from "./teams/tokenStore.ts";

/** What a change to a message that Teams or Slack already has is called when it goes wrong. */
export interface ChatChangeWords {
  readonly sendingIsOff: string;
  readonly notDone: string;
  readonly mayNotBeDone: string;
}

const REASONS: Record<ChatProblemKind, string> = {
  denied: "The sign-in could not be read.",
  signed_out: "The sign-in has expired.",
  rate_limited: "Try again in a minute.",
  unreachable: "There is no connection.",
  refused: "It is not allowed on this message.",
};
const CHANNEL_IS_OFF = "This chat is turned off in Settings.";

/** Keeps the words of a change that was not even tried. */
class ChatChangeRefusal extends Schema.TaggedError<ChatChangeRefusal>()("ChatChangeRefusal", {
  message: Schema.String,
}) {}

const isChatChangeRefusal = Schema.is(ChatChangeRefusal);

function describeUnreachableConversation(containerId: string): string {
  if (findReachableChatConversation(containerId) !== undefined) return REASONS.rate_limited;
  const isUnlocked = containerId.startsWith("teams:")
    ? isTeamsSessionUnlocked()
    : isSlackSessionUnlocked();
  return isUnlocked ? REASONS.unreachable : REASONS.denied;
}

/** A delivered message and where its provider has it. */
export interface ChatChangeTarget extends ReachableChatConversation {
  readonly externalId: string;
  readonly isOwn: boolean;
  readonly hasReplies: boolean;
}

/** Finds a message to change, as long as sending, its account, and channel are on. */
export function findChatChangeTarget(
  store: StoreDb,
  itemId: string,
  words: ChatChangeWords,
): ChatChangeTarget {
  if (!store.allowSend) throw new ChatChangeRefusal({ message: words.sendingIsOff });
  const refuse = (reason: string) =>
    new ChatChangeRefusal({ message: `${words.notDone} ${reason}` });
  const message = sqlGet<{
    readonly account_id: string;
    readonly container_id: string;
    readonly external_id: string;
    readonly is_own: number;
    readonly reply_count: number;
  }>(
    store.db,
    `SELECT account_id, container_id, external_id, reply_count, (flags_mask & 8) != 0 AS is_own
     FROM items WHERE id = ? AND id NOT LIKE 'msg-local-%'`,
    itemId,
  );
  if (message === undefined) throw refuse(REASONS.unreachable);
  if (!isChatContainerActive(store, message.account_id, message.container_id)) {
    throw refuse(CHANNEL_IS_OFF);
  }
  const conversation = findUsableConversation(message.container_id, store);
  if (conversation === undefined) {
    throw refuse(describeUnreachableConversation(message.container_id));
  }
  return {
    ...conversation,
    externalId: message.external_id,
    isOwn: message.is_own === 1,
    hasReplies: message.reply_count > 0,
  };
}

/** A change that Teams or Slack does not take on this message. */
export function toNotAllowedError(words: ChatChangeWords): Error {
  return new Error(`${words.notDone} ${REASONS.refused}`);
}

/** Tells a change that was certainly not made from one whose answer got lost. */
export function toChatChangeError(store: StoreDb, err: unknown, words: ChatChangeWords): Error {
  if (!store.allowSend) return new Error(words.sendingIsOff, { cause: err });
  if (isChatChangeRefusal(err)) return err;
  const problem = classifyChatProblem(err);
  const mayBeDone = problem === "unreachable" && classifyChatSendError(err).status === "uncertain";
  const message = mayBeDone ? words.mayNotBeDone : `${words.notDone} ${REASONS[problem]}`;
  return new Error(message, { cause: err });
}
