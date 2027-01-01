// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { parseJsonSafe, sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { ApprovableDraftRow } from "../../writing/store/draftReplyPayload.ts";
import { SENT_BY_PERSON_SQL } from "../waitReasons.ts";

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

/**
 * Drops what connections have queued for a reaction, so it cannot undo what the person does now. A
 * WhatsApp message has one reaction of the person, so there any other one would undo it too.
 */
export function cancelQueuedReactions(store: StoreDb, itemId: string, emoji: string): void {
  const queued = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM outbox WHERE kind = 'agent_draft_approve' AND state = 'pending_undo'
       AND payload_json ->> '$.reaction.itemId' = ?
       AND (payload_json ->> '$.reaction.emoji' = ? OR account_id LIKE 'whatsapp:%')`,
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
