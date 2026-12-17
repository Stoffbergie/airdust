// @effect-diagnostics globalDate:off
import type { MailScriptRunner } from "../adapters/mail/mailScripting.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  type MailSendOutcome,
  type MailSendRequest,
  sendMailViaAppleMail,
} from "./mailSendAdapter.ts";
import {
  buildMailRequestFromOutbox,
  type ClaimedOutboxRow,
  verifyAgentDraftPolicy,
} from "./outboxPolicy.ts";

export { type ClaimedOutboxRow };

const DEFAULT_UNDO_GRACE_MS = 5_000;
const MAX_BATCH_PER_TICK = 5;

/** Injectable chat send adapter plugged into the single outbox dispatcher (wired in PR 4). */
export type OutboxChatSender = (row: ClaimedOutboxRow) => Promise<MailSendOutcome>;

/** Options controlling one bounded outbox dispatch pass. */
export interface OutboxDispatchOptions {
  readonly mode: "live" | "local-fixtures";
  readonly dataDir: string;
  readonly runner: MailScriptRunner;
  readonly nowMs?: number | undefined;
  readonly undoGraceMs?: number | undefined;
  readonly mailSender?: ((req: MailSendRequest) => Promise<MailSendOutcome>) | undefined;
  readonly chatSender?: OutboxChatSender | undefined;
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
      `UPDATE outbox SET state = ?, provider_ref = ?, updated_at = ? WHERE id = ? AND state = ?`,
    )
    .run(args.state, args.providerRef, Date.now(), args.id, args.expectedState);
  store.bumpRevision();
}

function tryClaimCandidate(
  store: StoreDb,
  row: RawOutboxRow,
  nowMs: number,
): ClaimedOutboxRow | undefined {
  const account = sqlGet<{ readonly enabled: number }>(
    store.db,
    `SELECT enabled FROM accounts WHERE id = ?`,
    row.account_id,
  );
  if (account === undefined || account.enabled !== 1) {
    markOutboxTerminal(store, {
      id: row.id,
      state: "failed",
      providerRef: "error:account_disabled",
      expectedState: "pending_undo",
    });
    return undefined;
  }
  const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
  if (row.kind === "agent_draft_approve") {
    const policyCheck = verifyAgentDraftPolicy(store, payload);
    if (!policyCheck.ok) {
      markOutboxTerminal(store, {
        id: row.id,
        state: "failed",
        providerRef: policyCheck.reason ?? "error:send_policy_denied",
        expectedState: "pending_undo",
      });
      return undefined;
    }
  }
  const updated = store.db
    .prepare(
      `UPDATE outbox SET state = 'dispatching', updated_at = ? WHERE id = ? AND state = 'pending_undo'`,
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

function claimNextEligibleRow(
  store: StoreDb,
  nowMs: number,
  undoGraceMs: number,
): ClaimedOutboxRow | undefined {
  return store.transaction(() => {
    if (!store.allowSend) {
      return undefined;
    }
    const cutoff = nowMs - undoGraceMs;
    const candidates = sqlAll<RawOutboxRow>(
      store.db,
      `SELECT id, account_id, account_address, kind, payload_json, created_at
       FROM outbox
       WHERE state = 'pending_undo' AND created_at <= ?
       ORDER BY created_at ASC
       LIMIT ?`,
      cutoff,
      MAX_BATCH_PER_TICK,
    );
    for (const row of candidates) {
      const next = tryClaimCandidate(store, row, nowMs);
      if (next !== undefined) {
        store.bumpRevision();
        return next;
      }
    }
    return undefined;
  });
}

async function deliverSingleClaimedRow(
  store: StoreDb,
  row: ClaimedOutboxRow,
  options: OutboxDispatchOptions,
): Promise<MailSendOutcome> {
  const isMail =
    row.kind === "mail_new" ||
    row.kind === "mail_reply" ||
    (row.kind === "agent_draft_approve" && row.payload["kind"] === "mail");
  if (isMail) {
    const req = buildMailRequestFromOutbox(store, row);
    if ("error" in req) {
      return { status: "failed", reason: req.error };
    }
    const sender =
      options.mailSender ??
      ((mailReq: MailSendRequest) =>
        sendMailViaAppleMail(mailReq, { dataDir: options.dataDir, runner: options.runner }));
    return sender(req);
  }
  const isChat =
    row.kind === "chat_message" ||
    row.kind === "chat_thread_reply" ||
    (row.kind === "agent_draft_approve" && row.payload["kind"] !== "mail");
  if (isChat && options.chatSender !== undefined) {
    return options.chatSender(row);
  }
  return { status: "failed", reason: "error:transport_unavailable" };
}

function persistDeliveryOutcome(
  store: StoreDb,
  outboxId: string,
  outcome: MailSendOutcome,
): "confirmed" | "failed" | "uncertain" {
  const providerRef = outcome.status === "confirmed" ? outcome.providerRef : outcome.reason;
  markOutboxTerminal(store, {
    id: outboxId,
    state: outcome.status,
    providerRef,
    expectedState: "dispatching",
  });
  return outcome.status;
}

/**
 * Single lint-enforced outbox dispatcher. Atomically claims eligible `pending_undo` rows inside
 * `BEGIN IMMEDIATE` (re-checking `allowSend`, enabled account, and agent send policy), never
 * flushes historical `staged_no_send` rows, and never auto-retries `uncertain` rows.
 */
export async function dispatchPendingOutbox(
  store: StoreDb,
  options: OutboxDispatchOptions,
): Promise<{
  readonly claimed: number;
  readonly confirmed: number;
  readonly failed: number;
  readonly uncertain: number;
}> {
  if (options.mode !== "live") {
    return { claimed: 0, confirmed: 0, failed: 0, uncertain: 0 };
  }
  const undoGraceMs = options.undoGraceMs ?? DEFAULT_UNDO_GRACE_MS;
  let claimed = 0;
  let confirmed = 0;
  let failed = 0;
  let uncertain = 0;

  for (let i = 0; i < MAX_BATCH_PER_TICK; i += 1) {
    const row = claimNextEligibleRow(store, options.nowMs ?? Date.now(), undoGraceMs);
    if (row === undefined) {
      break;
    }
    claimed += 1;
    let outcome: MailSendOutcome;
    try {
      outcome = await deliverSingleClaimedRow(store, row, options);
    } catch (err) {
      outcome = {
        status: "uncertain",
        reason: err instanceof Error ? err.message : "dispatch_exception",
      };
    }
    const status = persistDeliveryOutcome(store, row.id, outcome);
    if (status === "confirmed") confirmed += 1;
    else if (status === "failed") failed += 1;
    else uncertain += 1;
  }
  return { claimed, confirmed, failed, uncertain };
}

/** Reconciles `uncertain` mail outbox rows to `confirmed` if Sent contains their stamped Message-ID. */
export function reconcileUncertainMailOutbox(
  store: StoreDb,
  hasSentCopy: (messageId: string) => boolean,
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
    if (messageId.length > 0 && hasSentCopy(messageId)) {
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
