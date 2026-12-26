// @effect-diagnostics globalDate:off
import type { MailScriptRunner } from "../adapters/mail/mailScripting.ts";
import { sendSlackOutboxRow } from "../adapters/slack/slackSend.ts";
import { sendTeamsOutboxRow } from "../adapters/teams/teamsSend.ts";
import { sendTeamsMeeting } from "../adapters/teams/teamsSendMeeting.ts";
import { heldStateSql } from "../store/heldState.ts";
import { parseJsonSafe, sqlAll } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type HeldChats, reconcileChatOutboxItem, withoutHeld } from "./chatOutboxReconcile.ts";
import type { SentCopyCheck } from "./heldMail.ts";
import { type MailSendRequest, sendMailViaAppleMail } from "./mailSendAdapter.ts";
import {
  buildMailRequestFromOutbox,
  type ClaimedOutboxRow,
  type OutboxDeliveryOutcome,
} from "./outboxPolicy.ts";
import { sendsAtSql } from "./sendGrace.ts";
import { findRefusal, watchPermission } from "./sendPermission.ts";
import { NEVER_CONNECTED, returnToQueue } from "./waitingForNetwork.ts";
import { holdUnansweredMail, isMail, type MailAnswer } from "./waitingMail.ts";

export { type ClaimedOutboxRow };

const MAX_BATCH_PER_TICK = 5;
const CHAT_KINDS = new Set(["agent_draft_approve", "chat_message", "chat_thread_reply"]);

/** Injectable chat send adapter plugged into the single outbox dispatcher. */
export type OutboxChatSender = (row: ClaimedOutboxRow) => Promise<OutboxDeliveryOutcome>;

/** Options controlling one bounded outbox dispatch pass. */
export interface OutboxDispatchOptions {
  readonly mode: "live" | "local-fixtures";
  readonly dataDir: string;
  readonly runner: MailScriptRunner;
  readonly nowMs?: number | undefined;
  readonly undoGraceMs?: number | undefined;
  readonly mailSender?: ((req: MailSendRequest) => Promise<OutboxDeliveryOutcome>) | undefined;
  readonly chatSender?: OutboxChatSender | undefined;
  readonly hasSentCopy?: SentCopyCheck | undefined;
  readonly heldChatSources?: HeldChats | undefined;
  readonly checkMail?: MailAnswer | undefined;
  readonly isOffline?: (() => boolean) | undefined;
}

interface RawOutboxRow {
  readonly id: string;
  readonly account_id: string;
  readonly account_address: string;
  readonly kind: string;
  readonly payload_json: string;
  readonly created_at: number;
}

function markOutboxTerminal(
  store: StoreDb,
  args: {
    readonly id: string;
    readonly state: "confirmed" | "failed" | "uncertain";
    readonly providerRef: string;
    readonly expectedState: "pending_undo" | "dispatching";
  },
): void {
  store.db
    .prepare(
      `UPDATE outbox SET state = ${args.state === "failed" ? heldStateSql("failed") : `'${args.state}'`},
         provider_ref = ?, updated_at = ?
       WHERE id = ? AND state = ?`,
    )
    .run(args.providerRef, Date.now(), args.id, args.expectedState);
  store.bumpRevision();
}

function failPreClaimRow(
  store: StoreDb,
  row: RawOutboxRow,
  payload: Record<string, unknown>,
  reason: string,
): undefined {
  markOutboxTerminal(store, {
    id: row.id,
    state: "failed",
    providerRef: reason,
    expectedState: "pending_undo",
  });
  reconcileChatOutboxItem(
    store,
    {
      id: row.id,
      accountId: row.account_id,
      accountAddress: row.account_address,
      kind: row.kind,
      payload,
    },
    { status: "failed", reason },
  );
  return undefined;
}

function tryClaimCandidate(
  store: StoreDb,
  row: RawOutboxRow,
  nowMs: number,
  checkMail: MailAnswer | undefined,
): ClaimedOutboxRow | undefined {
  const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
  const refusal = findRefusal(store, { accountId: row.account_id, kind: row.kind, payload });
  if (refusal !== undefined) return failPreClaimRow(store, row, payload, refusal);
  if (isMail(row.kind, payload) && holdUnansweredMail(store, row.id, checkMail)) return undefined;
  const updated = store.db
    .prepare(
      `UPDATE outbox SET state = 'dispatching', provider_ref = NULL, updated_at = ?
       WHERE id = ? AND state = 'pending_undo'`,
    )
    .run(nowMs, row.id);
  if (updated.changes === 0) {
    return undefined;
  }
  return {
    id: row.id,
    accountId: row.account_id,
    accountAddress: row.account_address,
    kind: row.kind,
    payload,
  };
}

/** Claims the oldest message that may go out, leaving out accounts that could not be reached. */
function claimNextEligibleRow(
  store: StoreDb,
  options: OutboxDispatchOptions,
  unreachedAccountIds: ReadonlySet<string>,
): ClaimedOutboxRow | undefined {
  const nowMs = options.nowMs ?? Date.now();
  return store.transaction(() => {
    if (!store.allowSend || options.isOffline?.() === true) {
      return undefined;
    }
    const candidates = sqlAll<RawOutboxRow>(
      store.db,
      `SELECT id, account_id, account_address, kind, payload_json, created_at
       FROM outbox
       WHERE state = 'pending_undo' AND ${sendsAtSql(options.undoGraceMs)} <= ? ${withoutHeld(options.heldChatSources)}
         AND account_id NOT IN (SELECT value FROM json_each(?))
       ORDER BY created_at ASC, rowid ASC`,
      nowMs,
      JSON.stringify([...unreachedAccountIds]),
    );
    for (const row of candidates) {
      const next = tryClaimCandidate(store, row, nowMs, options.checkMail);
      if (next !== undefined) {
        store.bumpRevision();
        return next;
      }
    }
    return undefined;
  });
}

function deliverChatRow(
  store: StoreDb,
  row: ClaimedOutboxRow,
  options: OutboxDispatchOptions,
): Promise<OutboxDeliveryOutcome> {
  if (options.chatSender !== undefined) return options.chatSender(row);
  if (row.accountId.startsWith("teams:")) return sendTeamsOutboxRow(store, row);
  if (row.accountId.startsWith("slack:")) return sendSlackOutboxRow(store, row);
  return Promise.resolve({ status: "failed", reason: "error:transport_unavailable" });
}

function buildRequestOrError(
  store: StoreDb,
  row: ClaimedOutboxRow,
): ReturnType<typeof buildMailRequestFromOutbox> {
  try {
    return buildMailRequestFromOutbox(store, row);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "error:invalid_message" };
  }
}

/** Looks in Sent once more before a mail that may have been sent before goes out again. */
function checkEarlierSend(
  row: ClaimedOutboxRow,
  hasSentCopy: OutboxDispatchOptions["hasSentCopy"],
): OutboxDeliveryOutcome | undefined {
  const messageId = row.payload["messageId"];
  if (row.payload["mayHaveBeenSent"] !== 1 || typeof messageId !== "string") return undefined;
  const isFound = hasSentCopy?.(messageId, row.accountId);
  if (isFound === undefined) return { status: "uncertain", reason: "sent_not_readable" };
  return isFound ? { status: "confirmed", providerRef: messageId } : undefined;
}

async function deliverSingleClaimedRow(
  store: StoreDb,
  row: ClaimedOutboxRow,
  options: OutboxDispatchOptions,
): Promise<OutboxDeliveryOutcome> {
  if (isMail(row.kind, row.payload)) {
    const earlier = checkEarlierSend(row, options.hasSentCopy);
    if (earlier !== undefined) return earlier;
    const req = buildRequestOrError(store, row);
    if ("error" in req) return { status: "failed", reason: req.error };
    const sender =
      options.mailSender ??
      ((mailReq: MailSendRequest) =>
        sendMailViaAppleMail(mailReq, {
          dataDir: options.dataDir,
          runner: options.runner,
          findRefusal: watchPermission(store, row),
        }));
    return sender(req);
  }
  if (row.kind.startsWith("teams_meeting_")) return sendTeamsMeeting(store, row);
  const isChat = CHAT_KINDS.has(row.kind);
  return isChat
    ? deliverChatRow(store, row, options)
    : { status: "failed", reason: "error:transport_unavailable" };
}

function persistDeliveryOutcome(
  store: StoreDb,
  row: ClaimedOutboxRow,
  outcome: OutboxDeliveryOutcome,
): "confirmed" | "failed" | "uncertain" {
  const providerRef = outcome.status === "confirmed" ? outcome.providerRef : outcome.reason;
  store.transaction(() => {
    markOutboxTerminal(store, {
      id: row.id,
      state: outcome.status,
      providerRef,
      expectedState: "dispatching",
    });
    reconcileChatOutboxItem(store, row, outcome);
  });
  return outcome.status;
}

async function deliverOrDoubt(
  store: StoreDb,
  row: ClaimedOutboxRow,
  options: OutboxDispatchOptions,
): Promise<OutboxDeliveryOutcome> {
  try {
    return await deliverSingleClaimedRow(store, row, options);
  } catch (err) {
    const reason = err instanceof Error ? err.message : "dispatch_exception";
    return { status: "uncertain", reason };
  }
}

/**
 * Single lint-enforced outbox dispatcher. Atomically claims eligible `pending_undo` rows inside
 * `BEGIN IMMEDIATE` (re-checking `allowSend`, enabled account, and agent send policy), never
 * flushes historical `staged_no_send` rows, and never auto-retries `uncertain` rows. A message goes
 * back to the queue only when no connection was made, which leaves no doubt that it did not go
 * out.
 */
export async function dispatchPendingOutbox(
  store: StoreDb,
  options: OutboxDispatchOptions,
): Promise<{
  readonly claimed: number;
  readonly confirmed: number;
  readonly failed: number;
  readonly uncertain: number;
  /** Whether more can go out at once. Never when nothing could be reached. */
  readonly hasMore: boolean;
}> {
  if (options.mode !== "live") {
    return { claimed: 0, confirmed: 0, failed: 0, uncertain: 0, hasMore: false };
  }
  let claimed = 0;
  let confirmed = 0;
  let failed = 0;
  let uncertain = 0;
  const unreachedAccountIds = new Set<string>();

  for (let i = 0; i < MAX_BATCH_PER_TICK; i += 1) {
    const row = claimNextEligibleRow(store, options, unreachedAccountIds);
    if (row === undefined) {
      break;
    }
    claimed += 1;
    const { sendingStops } = store;
    const outcome = await deliverOrDoubt(store, row, options);
    if (outcome.status === "failed" && outcome.reason === NEVER_CONNECTED) {
      returnToQueue(store, row, sendingStops);
      unreachedAccountIds.add(row.accountId);
      continue;
    }
    const status = persistDeliveryOutcome(store, row, outcome);
    if (status === "confirmed") confirmed += 1;
    else if (status === "failed") failed += 1;
    else uncertain += 1;
  }
  const hasMore = claimed === MAX_BATCH_PER_TICK && claimed > unreachedAccountIds.size;
  return { claimed, confirmed, failed, uncertain, hasMore };
}

/** Reconciles `uncertain` mail outbox rows to `confirmed` if Sent contains their stamped Message-ID. */
export function reconcileUncertainMailOutbox(
  store: StoreDb,
  hasSentCopy: (messageId: string) => boolean | undefined,
): number {
  const rows = sqlAll<{ readonly id: string; readonly payload_json: string }>(
    store.db,
    `SELECT id, payload_json FROM outbox
     WHERE state = 'uncertain' AND kind IN ('mail_new', 'mail_reply', 'agent_draft_approve')`,
  );
  let reconciled = 0;
  for (const row of rows) {
    const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
    const messageId = typeof payload["messageId"] === "string" ? payload["messageId"] : "";
    if (messageId.length > 0 && hasSentCopy(messageId) === true) {
      store.db
        .prepare(
          `UPDATE outbox SET state = 'confirmed', provider_ref = ?, updated_at = ? WHERE id = ? AND state = 'uncertain'`,
        )
        .run(messageId, Date.now(), row.id);
      reconciled += 1;
    }
  }
  if (reconciled > 0) {
    store.bumpRevision();
  }
  return reconciled;
}
