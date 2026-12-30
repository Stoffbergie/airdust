// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import { KnownFailure } from "@airdust/shared/knownFailure";

import type { ApprovableDraftRow } from "../store/draftReplyPayload.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { SENT_BY_PERSON_SQL } from "./waitReasons.ts";

/** A reaction that a connection wants on one message, or wants to take back. */
export interface AgentReaction {
  readonly itemId: string;
  readonly channelId: string;
  /** The emoji as messages show it: a sign, or `:name:` for one a workspace made. */
  readonly emoji: string;
  /** What the chat app calls it, where that cannot be told from the emoji. */
  readonly key?: string | undefined;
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

/** Whether this connection was the last to change the reaction here, and put it there. */
export function hasReacted(store: StoreDb, connectionId: string, reaction: AgentReaction): boolean {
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

/** Whether the connection that asked for a draft put this reaction there. */
export function isReactionOfDraft(
  store: StoreDb,
  draftId: string,
  reaction: AgentReaction,
): boolean {
  const draft = sqlGet<{ readonly agentId: string }>(
    store.db,
    `SELECT agent_id AS agentId FROM drafts WHERE id = ?`,
    draftId,
  );
  return draft !== undefined && hasReacted(store, draft.agentId, reaction);
}

/** Makes a reaction the person's own from now on, because they changed it themselves. */
export function claimReaction(store: StoreDb, itemId: string, emoji: string): void {
  store.db
    .prepare(
      `UPDATE outbox SET provider_ref = ?
       WHERE kind = 'agent_draft_approve' AND state = 'confirmed'
         AND payload_json ->> '$.reaction.itemId' = ? AND payload_json ->> '$.reaction.emoji' = ?`,
    )
    .run(ALREADY_SO, itemId, emoji);
}

/** Drops what connections have queued for a reaction, so it cannot undo what the person does now. */
export function cancelQueuedReactions(store: StoreDb, itemId: string, emoji: string): void {
  const queued = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM outbox WHERE kind = 'agent_draft_approve' AND state = 'pending_undo'
       AND payload_json ->> '$.reaction.itemId' = ? AND payload_json ->> '$.reaction.emoji' = ?`,
    itemId,
    emoji,
  );
  for (const { id } of queued) store.cancelOutboxEntry(id);
}

/** Queues a reaction again that did not go out. One that did after all stays as it is there. */
export function sendHeldReaction(store: StoreDb, outboxId: string): { readonly state: string } {
  if (!store.allowSend) throw new KnownFailure("Turn on sending first");
  const now = Date.now();
  const queued = store.db
    .prepare(
      `UPDATE outbox SET state = 'pending_undo', provider_ref = NULL, send_at = NULL,
         created_at = ?, updated_at = ?, payload_json = ${SENT_BY_PERSON_SQL}
       WHERE id = ? AND state IN ('staged_no_send', 'failed', 'uncertain')`,
    )
    .run(now, now, outboxId);
  if (queued.changes === 0)
    throw new KnownFailure("This reaction is already being sent or has been sent");
  store.bumpRevision();
  return { state: "pending_undo" };
}
