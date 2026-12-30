// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { ApprovableDraftRow } from "../store/draftReplyPayload.ts";
import { parseJsonSafe } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

/** A reaction that a connection wants on one message, or wants to take back. */
export interface AgentReaction {
  readonly itemId: string;
  readonly channelId: string;
  /** The emoji as messages show it: a sign, or `:name:` for one a workspace made. */
  readonly emoji: string;
  readonly isOn: boolean;
}

/** What the outbox keeps of a reaction that somebody else had already put there or taken back. */
export const ALREADY_SO = "reaction:already_so";

interface WithReaction {
  readonly reaction?: AgentReaction | undefined;
}

/** Reads the reaction of a draft. Nothing when the draft is a message. */
export function readDraftReaction(replyJson: string | null): AgentReaction | undefined {
  return parseJsonSafe<WithReaction>(replyJson ?? "{}", {}).reaction;
}

/** Reads the reaction in the outbox. Nothing when a message goes out. */
export function readQueuedReaction(payload: WithReaction): AgentReaction | undefined {
  return payload.reaction;
}

/**
 * Queues the reaction of a draft. Its chat is only named inside the reaction, so that no message in
 * that chat waits for it or counts it as an answer.
 */
export function stageReaction(
  store: StoreDb,
  row: ApprovableDraftRow,
  options: { readonly reaction: AgentReaction; readonly isSentByAgent?: boolean | undefined },
) {
  return store.stageOutboxAction({
    opId: `react-${row.id}-${String(Date.now())}-${NodeCrypto.randomUUID().slice(0, 6)}`,
    accountId: row.account_id,
    accountAddress: row.account_address,
    kind: "agent_draft_approve",
    summary: `Approve ${row.draft_ref} (${row.subject})`,
    payload: {
      kind: "reaction",
      draftId: row.id,
      inboxId: row.inbox_id,
      subject: row.subject,
      closingText: row.closing_text,
      reaction: options.reaction,
      ...(options.isSentByAgent === true ? { sentByAgent: 1 } : {}),
    },
  });
}
