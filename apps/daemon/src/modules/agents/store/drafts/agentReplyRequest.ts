import { sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { getMailReader } from "../../../appModules.ts";
import { type AnsweredMessage, isAnswered } from "../../../outbox/alreadyAnswered.ts";
import { canReadHeaders } from "../../../outbox/mail/replyContext.ts";
import type { AgentText } from "./agentDraftRow.ts";

/** What a connection wants to answer, and with what. Everything else follows from the message. */
export interface ReplyRequest extends AgentText {
  readonly connectionId: string;
  /** The accounts the connection reads, and those of them it may do this in. */
  readonly accountIds: ReadonlyArray<string>;
  readonly allowedIds: ReadonlyArray<string>;
  /** Whether it goes out without being looked at. */
  readonly isSentUnseen?: boolean | undefined;
  readonly itemId: string;
}

type DraftProblem =
  | "notFound"
  | "unknownMessage"
  | "notAllowedHere"
  | "alreadyWaiting"
  | "alreadyAnswered"
  | "noRecipient"
  | "incomplete"
  | "tooLong";

/** A reply that now waits for the person, or why there is none. */
export type DraftReplyOutcome =
  | {
      readonly ok: true;
      readonly id: string;
      readonly accountId: string;
      readonly to: string;
      readonly subject: string;
      /** What it says, with the names of the people it names. */
      readonly text: string;
      /** The chat it is written in. Nothing for a mail. */
      readonly channelId?: string | undefined;
    }
  | { readonly ok: false; readonly problem: DraftProblem };

/** Whether a draft of a connection for a conversation still waits for the person. */
function isAlreadyWaiting(
  store: StoreDb,
  agentId: string,
  message: { readonly accountId: string; readonly threadId: string },
): boolean {
  const waiting = sqlGet(
    store.db,
    `SELECT 1 FROM drafts d JOIN inbox_items i ON i.id = d.inbox_id
     WHERE d.agent_id = ? AND d.account_id = ? AND d.state = 'pending_review'
       AND i.state IN ('open', 'snoozed') AND json_extract(d.reply_json, '$.threadId') = ?`,
    agentId,
    message.accountId,
    message.threadId,
  );
  return waiting !== undefined;
}

/**
 * Says why a connection may not answer this message, or nothing when it may. What goes out by
 * itself also needs a mail that says for certain who asks for the answer.
 */
export function findObstacle(
  store: StoreDb,
  { connectionId, isSentUnseen }: ReplyRequest,
  message: AnsweredMessage & {
    readonly threadId: string;
    /** Whether Apple Mail has not loaded the text of a mail. */
    readonly isPartial?: boolean | undefined;
  },
): DraftProblem | undefined {
  if (getMailReader().messages.isFiledOutOfSight(message.answeredItemId)) return "unknownMessage";
  if (isAlreadyWaiting(store, connectionId, message)) return "alreadyWaiting";
  if (isSentUnseen !== true) return undefined;
  if (isAnswered(store, message)) return "alreadyAnswered";
  if (message.channelId !== undefined) return undefined;
  const isComplete = !message.isPartial && canReadHeaders(store, message.answeredItemId);
  return isComplete ? undefined : "incomplete";
}
