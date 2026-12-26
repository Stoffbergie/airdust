import type { ChatDeliveryView } from "@airdust/contracts";

import {
  ANSWERED_MEANWHILE,
  LOOKING_FOR_ANSWERS,
  NOT_LOOKED_AT,
  WAITING_FOR_NETWORK,
} from "../outbox/waitReasons.ts";

/** Outbox states of a message that was not delivered, as an SQL list. */
const UNSENT_STATES_SQL = `'staged_no_send', 'failed', 'uncertain'`;

/**
 * Start of an SQL query on `unsent`, the messages that were written here and not delivered. They
 * are collected once for all chats, starting from the outbox, which is far smaller than `items`.
 */
export const WITH_UNSENT_SQL = `WITH unsent AS MATERIALIZED (
  SELECT i.rowid AS row, i.container_id, i.parent_item_id, i.created_at
  FROM outbox u CROSS JOIN items i ON i.id = u.op_id
  WHERE u.state IN (${UNSENT_STATES_SQL}))`;

const FAILURE_REASONS: Record<string, string> = {
  account_disabled: "This account is turned off in Settings.",
  attachments_unsupported: "Files cannot be sent from here yet.",
  http_413: "The message is too long.",
  is_archived: "This channel is archived.",
  msg_too_long: "The message is too long.",
  not_in_channel: "You are not in this channel.",
  offline: "There is no connection.",
  rate_limited: "Too many messages were sent at once.",
  restricted_action: "You are not allowed to post here.",
  sending_off: "Sending was turned off.",
  sign_in_failed: "Airdust could not sign in to Teams.",
  signed_out: "The sign-in has expired.",
};

const HELD_REASONS: Record<string, string> = {
  [ANSWERED_MEANWHILE]: "Someone wrote here before this went out.",
  [NOT_LOOKED_AT]: "Airdust could not check whether someone wrote here since.",
};

const WAITING_REASONS = new Set<string | null>([WAITING_FOR_NETWORK, LOOKING_FOR_ANSWERS]);

function describeFailure(providerRef: string | null): string {
  const code = (providerRef ?? "").replace(/^error:/, "");
  return FAILURE_REASONS[code] ?? `It was refused (${code || "no reason given"}).`;
}

/** Tells how far a message written here has come, or nothing once it was delivered. */
export function describeChatDelivery(row: {
  readonly outbox_id: string | null;
  readonly outbox_state: string | null;
  readonly outbox_ref: string | null;
}): ChatDeliveryView | undefined {
  const outboxId = row.outbox_id;
  if (outboxId === null) return undefined;
  switch (row.outbox_state) {
    case "pending_undo":
      return { outboxId, state: WAITING_REASONS.has(row.outbox_ref) ? "waiting" : "sending" };
    case "dispatching":
      return { outboxId, state: "sending" };
    case "staged_no_send":
      return { outboxId, state: "held", reason: HELD_REASONS[row.outbox_ref ?? ""] };
    case "failed":
      return { outboxId, state: "failed", reason: describeFailure(row.outbox_ref) };
    case "uncertain":
      return { outboxId, state: "uncertain" };
    case null:
    default:
      return undefined;
  }
}
