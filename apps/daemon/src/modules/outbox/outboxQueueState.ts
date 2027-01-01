// @effect-diagnostics globalDate:off
import { parseJsonSafe, sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import {
  IS_LOOKED_AT_SQL,
  listWaitingConversations,
  type OutboxPlace,
  waitWithConversation,
} from "./answeredMeanwhile.ts";
import { settleMeetingMail } from "./calendar/mailMeetingResult.ts";
import {
  type HeldChats,
  reconcileChatOutboxItem,
  withoutHeld,
} from "./chat/chatOutboxReconcile.ts";
import { holdUnansweredMail, isMail, type MailAnswer } from "./mail/waitingMail.ts";
import { IN_ORDER_SQL, IN_LANE_SQL, type OutboxLane } from "./outboxLanes.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "./outboxPolicy.ts";
import { COUNT_TRY_SQL } from "./quietTries.ts";
import { findRefusal } from "./sendPermission.ts";
import { SENDS_AT_SQL } from "./sendTimes.ts";
import { heldStateSql } from "./store/heldState.ts";

interface RawOutboxRow extends OutboxPlace {
  readonly id: string;
  readonly account_id: string;
  readonly account_address: string;
  readonly kind: string;
  readonly payload_json: string;
}

/** Options needed to claim the next due outbox row. */
export interface ClaimOutboxOptions {
  readonly nowMs?: number | undefined;
  readonly heldChatSources?: HeldChats | undefined;
  readonly isOffline?: (() => boolean) | undefined;
  readonly checkMail?: MailAnswer | undefined;
  readonly lane?: OutboxLane | undefined;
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
         provider_ref = ?1, updated_at = ?2,
         payload_json = json_set(${args.state === "uncertain" ? COUNT_TRY_SQL : "payload_json"}, '$.triedAt', ?2)
       WHERE id = ?3 AND state = ?4`,
    )
    .run(args.providerRef, Date.now(), args.id, args.expectedState);
  store.bumpRevision();
}

function failPreClaimRow(
  store: StoreDb,
  row: RawOutboxRow,
  payload: Record<string, unknown>,
  reason: string,
): "refused" {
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
  return "refused";
}

function tryClaimCandidate(
  store: StoreDb,
  row: RawOutboxRow,
  options: ClaimOutboxOptions,
  waiting: ReturnType<typeof listWaitingConversations>,
): ClaimedOutboxRow | "refused" | undefined {
  const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
  if (waitWithConversation(store, { ...row, payload }, waiting)) return undefined;
  const message = { id: row.id, accountId: row.account_id, kind: row.kind, payload };
  const refusal = findRefusal(store, message);
  if (refusal !== undefined) return failPreClaimRow(store, row, payload, refusal);
  if (isMail(row.kind, payload) && holdUnansweredMail(store, row.id, options.checkMail))
    return undefined;
  const updated = store.db
    .prepare(
      `UPDATE outbox SET state = 'dispatching', provider_ref = NULL, updated_at = ?
       WHERE id = ? AND state = 'pending_undo'`,
    )
    .run(options.nowMs ?? Date.now(), row.id);
  if (updated.changes === 0) {
    return undefined;
  }
  return { ...message, accountAddress: row.account_address };
}

/**
 * Claims the oldest message that may go out, leaving out accounts that could not be reached. Says
 * so when it only refused some, as others may have waited for those.
 */
export function claimNextEligibleRow(
  store: StoreDb,
  options: ClaimOutboxOptions,
  unreachedAccountIds: ReadonlySet<string>,
): ClaimedOutboxRow | "refused" | undefined {
  const nowMs = options.nowMs ?? Date.now();
  return store.transaction(() => {
    if (!store.allowSend || options.isOffline?.() === true) {
      return undefined;
    }
    const candidates = sqlAll<RawOutboxRow>(
      store.db,
      `SELECT rowid, id, account_id, account_address, kind, payload_json, created_at
       FROM outbox
       WHERE state = 'pending_undo' AND ${SENDS_AT_SQL} <= ? ${withoutHeld(options.heldChatSources)}
         AND account_id NOT IN (SELECT value FROM json_each(?)) AND ${IS_LOOKED_AT_SQL}
         ${options.lane === undefined ? "" : IN_LANE_SQL} ${IN_ORDER_SQL}
       ORDER BY created_at ASC, rowid ASC`,
      nowMs,
      JSON.stringify([...unreachedAccountIds]),
      ...(options.lane === undefined
        ? []
        : [options.lane.accountId, Number(options.lane.hasFiles)]),
    );
    const waiting = listWaitingConversations(store);
    let hasRefused = false;
    for (const row of candidates) {
      const next = tryClaimCandidate(store, row, options, waiting);
      if (next === "refused") {
        hasRefused = true;
      } else if (next !== undefined) {
        store.bumpRevision();
        return next;
      }
    }
    return hasRefused ? "refused" : undefined;
  });
}

/** Persists a terminal delivery outcome and reconciles local chat and meeting rows. */
export function persistDeliveryOutcome(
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
    if (outcome.status === "confirmed") settleMeetingMail(store, row.id);
  });
  return outcome.status;
}
