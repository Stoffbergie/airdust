import { findReactionEmoji } from "../adapters/reactionKeys.ts";
import { type AgentReaction, ALREADY_SO } from "../outbox/agentReaction.ts";
import { describeAnswered } from "./AgentChatDraft.ts";
import { insertAgentDraft } from "./agentDraftRow.ts";
import { readChatReactions } from "./chatReactions.ts";
import { findChatMessage } from "./chatToAnswer.ts";
import { sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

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
  | "unsupported"
  | "notAllowedHere"
  | "unknownEmoji"
  | "alreadyThere"
  | "notYours"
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

/** Whether this connection was the last to change the reaction here, and put it there. */
function hasReacted(store: StoreDb, connectionId: string, reaction: AgentReaction): boolean {
  const last = sqlGet<{ readonly agentId: string; readonly isOn: number }>(
    store.db,
    `SELECT d.agent_id AS agentId, o.payload_json ->> '$.reaction.isOn' AS isOn
     FROM outbox o JOIN drafts d ON d.id = o.payload_json ->> '$.draftId'
     WHERE o.state = 'confirmed' AND o.payload_json ->> '$.reaction.itemId' = ?
       AND o.payload_json ->> '$.reaction.emoji' = ?
       AND NOT (o.payload_json ->> '$.reaction.isOn' = 1 AND o.provider_ref IS ?)
     ORDER BY o.created_at DESC, o.rowid DESC LIMIT 1`,
    reaction.itemId,
    reaction.emoji,
    ALREADY_SO,
  );
  return last?.agentId === connectionId && last.isOn === 1;
}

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
  if (!isOn && !(isThere && hasReacted(store, request.connectionId, reaction))) return "notYours";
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
  if (source === "whatsapp") return { ok: false, problem: "unsupported" };
  if (!allowedIds.includes(accountId)) return { ok: false, problem: "notAllowedHere" };
  const emoji = findReactionEmoji(store, { accountId, itemId }, request.emoji);
  if (emoji === undefined) return { ok: false, problem: "unknownEmoji" };
  const reaction = { itemId, channelId, emoji, isOn };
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
    answeredJson: describeAnswered({ name, answered: message }),
    replyJson: JSON.stringify({ reaction }),
    chat: { id: channelId, name, source },
  });
  return { ok: true, id, accountId, to: name, subject, channelId, emoji };
}
