import { Schema } from "effect";

import { KnownFailure, toFailure } from "@airdust/shared/knownFailure";

import { sqlGet } from "../store/queryRows.ts";
import { DELETED_FLAG, hasQuotedThreads } from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { isChatContainerActive } from "./chatContainerStore.ts";
import { isChatEditRefusal } from "./chatEditRefusal.ts";
import {
  findReachableChatConversation,
  type ReachableChatConversation,
} from "./chatOpenedConversations.ts";
import {
  type ChatProblemKind,
  classifyChatProblem,
  didProviderAnswer,
  isConnectionLost,
} from "./chatProblem.ts";
import { areChatRequestsPaused } from "./chatReach.ts";
import { findUsableConversation } from "./chatReading.ts";
import { classifyChatSendError, isChatUnsentError } from "./chatSendFailure.ts";
import { isSlackApiError } from "./slack/slackHttp.ts";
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
const TOO_OLD = "It is too old to change.";
const IS_DELETED = "It was deleted.";
const CHANNEL_IS_OFF = "This chat is turned off in Settings.";

/** Keeps the words of a change that was not even tried. */
class ChatChangeRefusal extends Schema.TaggedError<ChatChangeRefusal>()("ChatChangeRefusal", {
  message: Schema.String,
}) {}

const isChatChangeRefusal = Schema.is(ChatChangeRefusal);

/** Says that something was not done and why, or only why when that is clear. */
export function describeNotDone({ notDone }: ChatChangeWords, reason: string): string {
  return `${notDone} ${reason}`.trim();
}

function describeUnreachableConversation(containerId: string): string {
  if (areChatRequestsPaused(containerId)) return REASONS.unreachable;
  if (findReachableChatConversation(containerId) !== undefined) return REASONS.rate_limited;
  const isUnlocked = containerId.startsWith("teams:")
    ? isTeamsSessionUnlocked()
    : isSlackSessionUnlocked();
  return isUnlocked ? REASONS.unreachable : REASONS.denied;
}

/** A delivered message and where its provider has it. */
export interface ChatChangeTarget extends ReachableChatConversation {
  readonly externalId: string;
  /** The first message of its thread, for a reply that its provider has in one too. */
  readonly rootExternalId: string | undefined;
  readonly isOwn: boolean;
}

/** Finds a message to change, as long as sending, its account, and channel are on. */
export function findChatChangeTarget(
  store: StoreDb,
  itemId: string,
  words: ChatChangeWords,
): ChatChangeTarget {
  if (!store.allowSend) throw new ChatChangeRefusal({ message: words.sendingIsOff });
  const refuse = (reason: string) =>
    new ChatChangeRefusal({ message: describeNotDone(words, reason) });
  const message = sqlGet<{
    readonly account_id: string;
    readonly container_id: string;
    readonly external_id: string;
    readonly parent_item_id: string | null;
    readonly is_own: number;
    readonly is_deleted: number;
  }>(
    store.db,
    `SELECT account_id, container_id, external_id, parent_item_id, (flags_mask & 8) != 0 AS is_own,
       (flags_mask & ${String(DELETED_FLAG)}) != 0 AS is_deleted
     FROM items WHERE id = ? AND id NOT LIKE 'msg-local-%'`,
    itemId,
  );
  if (message === undefined) throw refuse(REASONS.unreachable);
  if (message.is_deleted === 1) throw refuse(IS_DELETED);
  if (!isChatContainerActive(store, message.account_id, message.container_id)) {
    throw refuse(CHANNEL_IS_OFF);
  }
  const conversation = findUsableConversation(message.container_id, store);
  if (conversation === undefined) {
    throw refuse(describeUnreachableConversation(message.container_id));
  }
  const hasRoot = !hasQuotedThreads(conversation.listed.container);
  return {
    ...conversation,
    externalId: message.external_id,
    rootExternalId: hasRoot ? message.parent_item_id?.split(":").at(-1) : undefined,
    isOwn: message.is_own === 1,
  };
}

/** A change that Teams or Slack does not take on this message. */
export function toNotAllowedError(words: ChatChangeWords): Error {
  return new KnownFailure(describeNotDone(words, REASONS.refused));
}

/** Whether the answer of an app or the connection explains it, and not a fault of Airdust. */
function isExplained(err: unknown): boolean {
  return err instanceof KnownFailure || didProviderAnswer(err) || isConnectionLost(err);
}

/** Tells a change that was certainly not made from one whose answer got lost. */
export function toChatChangeError(store: StoreDb, err: unknown, words: ChatChangeWords): Error {
  if (!store.allowSend) return new KnownFailure(words.sendingIsOff, { cause: err });
  if (isChatChangeRefusal(err)) return new KnownFailure(err.message);
  if (isChatEditRefusal(err)) return new KnownFailure(describeNotDone(words, err.message));
  const wasUnsent = isChatUnsentError(err);
  const cause = wasUnsent ? err.cause : err;
  const problem = classifyChatProblem(cause);
  const mayBeSent = !wasUnsent && classifyChatSendError(err).status === "uncertain";
  const mayBeDone = problem === "unreachable" && mayBeSent;
  const isTooOld = isSlackApiError(err) && err.code === "edit_window_closed";
  const reason = isTooOld ? TOO_OLD : REASONS[problem];
  const message = mayBeDone ? words.mayNotBeDone : describeNotDone(words, reason);
  const known = isExplained(cause) ? message : undefined;
  return toFailure(known, message, { cause: err });
}
