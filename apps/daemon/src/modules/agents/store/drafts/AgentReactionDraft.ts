import { sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { findReactionEmoji } from "../../../chat/reactions/reactionKeys.ts";
import { findChatMessage } from "../../../chat/store/list/chatToAnswer.ts";
import { readChatReactions } from "../../../chat/store/messages/storedReactions.ts";
import type { AgentReaction } from "../../../outbox/chat/agentReaction.ts";
import { insertAgentDraft } from "./agentDraftRow.ts";
import { describeAnswered } from "./answeredChatMessage.ts";

/** A reaction as a connection asks for it. */
export interface ReactionRequest {
  readonly connectionId: string;
  /** The accounts the connection reads, and those of them it may do this in. */
  readonly accountIds: ReadonlyArray<string>;
  readonly allowedIds: ReadonlyArray<string>;
  readonly itemId: string;
  readonly emoji: string;
  /** False to take a reaction back. */
  readonly isOn: boolean;
  /** Whether it goes out without being looked at. */
  readonly isSentUnseen?: boolean | undefined;
}

type ReactionProblem =
  | "notFound"
  | "notAllowedHere"
  | "unknownEmoji"
  | "alreadyThere"
  | "notThere"
  | "alreadyWaiting"
  | "wasStopped";

/** A reaction that now waits for the person, or why there is none. */
export type DraftReactionOutcome =
  | {
      readonly ok: true;
      readonly id: string;
      readonly accountId: string;
      readonly to: string;
      readonly subject: string;
      readonly channelId: string;
      readonly emoji: string;
    }
  | { readonly ok: false; readonly problem: ReactionProblem };

/** Says why the same change of this connection may not be asked for again, or nothing. */
function findEarlier(
  store: StoreDb,
  { connectionId, isSentUnseen }: ReactionRequest,
  { itemId, emoji, isOn }: AgentReaction,
): ReactionProblem | undefined {
  const earlier = sqlGet<{ readonly isWaiting: number; readonly outboxState: string | null }>(
    store.db,
    `SELECT d.state = 'pending_review' AND i.state IN ('open', 'snoozed') AS isWaiting,
            (SELECT o.state FROM outbox o WHERE o.payload_json ->> '$.draftId' = d.id
             ORDER BY o.created_at DESC, o.rowid DESC LIMIT 1) AS outboxState
     FROM drafts d JOIN inbox_items i ON i.id = d.inbox_id
     WHERE d.agent_id = ? AND d.reply_json ->> '$.reaction.itemId' = ?
       AND d.reply_json ->> '$.reaction.emoji' = ? AND d.reply_json ->> '$.reaction.isOn' = ?
     ORDER BY d.rowid DESC LIMIT 1`,
    connectionId,
    itemId,
    emoji,
    isOn ? 1 : 0,
  );
  if (earlier === undefined) return undefined;
  const { isWaiting, outboxState } = earlier;
  const isUnderway = outboxState === "pending_undo" || outboxState === "dispatching";
  if (isWaiting === 1 || isUnderway) return "alreadyWaiting";
  return isSentUnseen === true && outboxState === "cancelled" ? "wasStopped" : undefined;
}

function findObstacle(
  store: StoreDb,
  request: ReactionRequest,
  reaction: AgentReaction,
): ReactionProblem | undefined {
  const { itemId, emoji, isOn } = reaction;
  const isThere = readChatReactions(store, itemId).some(
    (shown) => shown.emoji === emoji && shown.meReacted,
  );
  if (isOn && isThere) return "alreadyThere";
  if (!isOn && !isThere) return "notThere";
  return findEarlier(store, request, reaction);
}

/** Has a reaction to one chat message wait for the person, on behalf of a connection. */
export function createAgentReactionDraft(
  store: StoreDb,
  request: ReactionRequest,
): DraftReactionOutcome {
  const { connectionId, accountIds, allowedIds, itemId, isOn } = request;
  const found = findChatMessage(store, accountIds, itemId);
  if (found === undefined) return { ok: false, problem: "notFound" };
  const { chat, message } = found;
  const { id: channelId, accountId, accountAddress, name, source } = chat;
  if (!allowedIds.includes(accountId)) return { ok: false, problem: "notAllowedHere" };
  const named = findReactionEmoji(store, { accountId, itemId }, request.emoji);
  if (named === undefined) return { ok: false, problem: "unknownEmoji" };
  const { emoji } = named;
  const reaction = { itemId, channelId, isOn, ...named };
  const problem = findObstacle(store, request, reaction);
  if (problem !== undefined) return { ok: false, problem };
  const subject = `Reaction in ${name}`;
  const id = insertAgentDraft(store, {
    connectionId,
    accountId,
    accountAddress,
    subject,
    text: isOn ? `React with ${emoji}` : `Take back ${emoji}`,
    receiver: name,
    toJson: "[]",
    answeredJson: describeAnswered(store, { name, answered: message }),
    replyJson: JSON.stringify({ reaction }),
    chat: { id: channelId, name, source },
  });
  return { ok: true, id, accountId, to: name, subject, channelId, emoji };
}
