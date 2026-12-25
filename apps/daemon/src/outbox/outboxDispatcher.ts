// @effect-diagnostics globalDate:off
import type { ChatSourceId } from "../adapters/chatSyncCoordinator.ts";
import type { MailScriptRunner } from "../adapters/mail/mailScripting.ts";
import { sendSlackOutboxRow } from "../adapters/slack/slackSend.ts";
import { sendTeamsOutboxRow } from "../adapters/teams/teamsSend.ts";
import { heldStateSql } from "../store/heldState.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { reconcileChatOutboxItem, withoutChatFilter } from "./chatOutboxReconcile.ts";
import type { SentCopyCheck } from "./heldMail.ts";
import { type MailSendRequest, sendMailViaAppleMail } from "./mailSendAdapter.ts";
import {
  buildMailRequestFromOutbox,
  type ClaimedOutboxRow,
  type OutboxDeliveryOutcome,
  verifyAgentDraftPolicy,
} from "./outboxPolicy.ts";

export { type ClaimedOutboxRow };

const DEFAULT_UNDO_GRACE_MS = 5_000;
const MAX_BATCH_PER_TICK = 5;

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
  readonly heldChatSources?: (() => ReadonlySet<ChatSourceId>) | undefined;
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

/** Says why a message may not go out: its account is off, or its agent has lost permission. */
function findRefusal(
  store: StoreDb,
  message: Pick<ClaimedOutboxRow, "accountId" | "kind" | "payload">,
): string | undefined {
  const account = sqlGet<{ readonly enabled: number }>(
    store.db,
    `SELECT enabled FROM accounts WHERE id = ?`,
    message.accountId,
  );
  if (account?.enabled !== 1) return "error:account_disabled";
  if (message.kind !== "agent_draft_approve") return undefined;
  const policyCheck = verifyAgentDraftPolicy(store, message.payload);
  return policyCheck.ok ? undefined : (policyCheck.reason ?? "error:send_policy_denied");
}

function tryClaimCandidate(
  store: StoreDb,
  row: RawOutboxRow,
  nowMs: number,
): ClaimedOutboxRow | undefined {
  const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
  const refusal = findRefusal(store, { accountId: row.account_id, kind: row.kind, payload });
  if (refusal !== undefined) return failPreClaimRow(store, row, payload, refusal);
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
  options: OutboxDispatchOptions,
): ClaimedOutboxRow | undefined {
  return store.transaction(() => {
    if (!store.allowSend) {
      return undefined;
    }
    const cutoff = nowMs - (options.undoGraceMs ?? DEFAULT_UNDO_GRACE_MS);
    const heldChats = options.heldChatSources?.() ?? new Set<ChatSourceId>();
    const candidates = sqlAll<RawOutboxRow>(
      store.db,
      `SELECT id, account_id, account_address, kind, payload_json, created_at
       FROM outbox
       WHERE state = 'pending_undo' AND created_at <= ? ${withoutChatFilter(heldChats)}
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

/** Mail can take a while to start, so permission is asked again right before it gets the mail. */
function watchPermission(store: StoreDb, row: ClaimedOutboxRow): () => string | undefined {
  const { sendingStops } = store;
  return () =>
    store.sendingStops === sendingStops
      ? findRefusal(store, row)
      : "Sending was turned off before this went out";
}

async function deliverSingleClaimedRow(
  store: StoreDb,
  row: ClaimedOutboxRow,
  options: OutboxDispatchOptions,
): Promise<OutboxDeliveryOutcome> {
  const isMail =
    row.kind === "mail_new" ||
    row.kind === "mail_reply" ||
    (row.kind === "agent_draft_approve" && row.payload["kind"] === "mail");
  if (isMail) {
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
  const isChat =
    row.kind === "chat_message" ||
    row.kind === "chat_thread_reply" ||
    (row.kind === "agent_draft_approve" && row.payload["kind"] !== "mail");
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
  let claimed = 0;
  let confirmed = 0;
  let failed = 0;
  let uncertain = 0;

  for (let i = 0; i < MAX_BATCH_PER_TICK; i += 1) {
    const row = claimNextEligibleRow(store, options.nowMs ?? Date.now(), options);
    if (row === undefined) {
      break;
    }
    claimed += 1;
    let outcome: OutboxDeliveryOutcome;
    try {
      outcome = await deliverSingleClaimedRow(store, row, options);
    } catch (err) {
      outcome = {
        status: "uncertain",
        reason: err instanceof Error ? err.message : "dispatch_exception",
      };
    }
    const status = persistDeliveryOutcome(store, row, outcome);
    if (status === "confirmed") confirmed += 1;
    else if (status === "failed") failed += 1;
    else uncertain += 1;
  }
  return { claimed, confirmed, failed, uncertain };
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
