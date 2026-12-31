// @effect-diagnostics globalDate:off
import { KnownFailure } from "@airdust/shared/knownFailure";

import { DRAFT_EVENT_KINDS_SQL } from "../store/meetingPayload.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { undoMsSql } from "../store/undoTimes.ts";
import { isBehindStuckPartSql } from "./outboxLanes.ts";
import { WAITS_FOR_NETWORK_SQL } from "./waitReasons.ts";

const MAIL_GRACE_MS = 8_000;
/** How long a message without a confirmation is looked for in each pass. */
const CONFIRMATION_WAIT_MS = 10 * 60_000;
const CHAT_GRACE_MS = 5_000;
/** Nobody read a reply that a connection sends by itself, so there is more time to stop it. */
const AGENT_GRACE_MS = 60_000;

const IS_MAIL_SQL = `(kind IN ('mail_new', 'mail_reply') OR kind LIKE 'mail_meeting_%'
  OR kind = 'agent_draft_approve' AND payload_json ->> '$.kind' = 'mail')`;

const IS_SENT_BY_AGENT_SQL = `(kind IN ('agent_draft_approve', 'chat_message', 'chat_thread_reply', ${DRAFT_EVENT_KINDS_SQL})
  AND payload_json ->> '$.sentByAgent' = 1)`;

/** SQL for when a queued message goes out, which leaves time to undo it. A mail gets longer. */
export const SENDS_AT_SQL = `coalesce(send_at, created_at + CASE
  WHEN ${IS_SENT_BY_AGENT_SQL} THEN ${undoMsSql("agents", AGENT_GRACE_MS)}
  WHEN ${IS_MAIL_SQL} THEN ${undoMsSql("own", MAIL_GRACE_MS)}
  ELSE ${undoMsSql("own", CHAT_GRACE_MS)} END)`;

/** SQL that leaves out what a connection sends by itself until its time to be stopped is over. */
export function isNotAgentsYetSql(nowMs: number): string {
  return `(${IS_SENT_BY_AGENT_SQL} IS NOT TRUE OR ${SENDS_AT_SQL} <= ${String(nowMs)})`;
}

/** SQL for that moment, which nobody knows while the message waits for a connection. */
export const KNOWN_SENDS_AT_SQL = `CASE
  WHEN state = 'pending_undo' AND ${WAITS_FOR_NETWORK_SQL} IS NOT TRUE
  THEN ${SENDS_AT_SQL} END`;

/** The same moment, unless one fixed time to undo is asked for. */
export function sendsAtSql(undoGraceMs: number | undefined): string {
  return undoGraceMs === undefined ? SENDS_AT_SQL : `(created_at + ${String(undoGraceMs)})`;
}

/** When the next message that is still waiting for its undo goes out. */
export function nextSendAt(store: StoreDb, nowMs: number): number | undefined {
  const next = sqlGet<{ readonly at: number | null }>(
    store.db,
    `SELECT min(${SENDS_AT_SQL}) AS at FROM outbox
     WHERE state = 'pending_undo' AND ${SENDS_AT_SQL} > ?`,
    nowMs,
  );
  return next?.at ?? undefined;
}

/** Whether a message should have left by now, or was sent lately without a confirmation. */
export function hasMessageUnderway(store: StoreDb, nowMs: number): boolean {
  const underway = sqlGet(
    store.db,
    `SELECT 1 FROM outbox
     WHERE (state IN ('pending_undo', 'dispatching') AND ${SENDS_AT_SQL} <= ?
         AND NOT ${isBehindStuckPartSql("outbox")})
       OR (state = 'uncertain' AND updated_at > ?) LIMIT 1`,
    nowMs,
    nowMs - CONFIRMATION_WAIT_MS,
  );
  return underway !== undefined;
}

/** When a queued message goes out by itself. Nothing while it waits for a connection. */
export function readSendsAt(store: StoreDb, outboxId: string): number | undefined {
  const row = sqlGet<{ readonly at: number | null }>(
    store.db,
    `SELECT ${KNOWN_SENDS_AT_SQL} AS at FROM outbox WHERE id = ?`,
    outboxId,
  );
  return row?.at ?? undefined;
}

/**
 * Keeps when each queued message goes out, so that another time to undo only counts from now on.
 * One that was taken back can be queued again as it was.
 */
export function keepSendTimes(store: StoreDb): void {
  store.db.exec(
    `UPDATE outbox SET send_at = ${SENDS_AT_SQL}
     WHERE state IN ('pending_undo', 'dispatching', 'cancelled') AND send_at IS NULL`,
  );
}

/**
 * Whether a queued message goes out at once, because the person chose to have no time to undo. One
 * that waits for a connection or for Mail can still be taken back.
 */
export function isSentAtOnce(db: StoreDb["db"], outboxId: string): boolean {
  const row = sqlGet(
    db,
    `SELECT 1 FROM outbox
     WHERE id = ? AND ${SENDS_AT_SQL} <= created_at AND provider_ref IS NULL`,
    outboxId,
  );
  return row !== undefined;
}

/** Gives up the time left to undo a mail, so that it goes out at once. That can be done once. */
export function sendQueuedMailNow(store: StoreDb, outboxId: string): { readonly ok: true } {
  const waiting = sqlGet(
    store.db,
    `SELECT 1 FROM outbox WHERE id = ? AND ${WAITS_FOR_NETWORK_SQL}`,
    outboxId,
  );
  if (waiting !== undefined) throw new KnownFailure("This mail goes out when you’re online");
  const now = Date.now();
  const updated = store.db
    .prepare(
      `UPDATE outbox SET send_at = ?, updated_at = ?
       WHERE id = ? AND state = 'pending_undo' AND ${IS_MAIL_SQL} AND ${SENDS_AT_SQL} > ?`,
    )
    .run(now, now, outboxId, now);
  if (updated.changes === 0)
    throw new KnownFailure("This mail is already being sent or has been sent");
  store.bumpRevision();
  return { ok: true };
}
