import type { ChatDeliveryView } from "@airdust/contracts";

/** Outbox states of a message that was not delivered, as an SQL list. */
export const UNSENT_STATES_SQL = `'staged_no_send', 'failed', 'uncertain'`;

/** SQL listing the messages `unsent` that were written here and not delivered. */
export const UNSENT_SQL = `SELECT 1 FROM outbox u JOIN items unsent ON unsent.id = u.op_id
  WHERE u.state IN (${UNSENT_STATES_SQL})`;

const FAILURE_REASONS: Record<string, string> = {
  account_disabled: "This account is turned off in Settings.",
  attachments_unsupported: "Files cannot be sent from here yet.",
  is_archived: "This channel is archived.",
  msg_too_long: "The message is too long.",
  not_in_channel: "You are not in this channel.",
  offline: "There is no connection.",
  rate_limited: "Too many messages were sent at once.",
  restricted_action: "You are not allowed to post here.",
  sending_off: "Sending was turned off.",
  signed_out: "The sign-in has expired.",
};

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
    case "dispatching":
      return { outboxId, state: "sending" };
    case "staged_no_send":
      return { outboxId, state: "held" };
    case "failed":
      return { outboxId, state: "failed", reason: describeFailure(row.outbox_ref) };
    case "uncertain":
      return { outboxId, state: "uncertain" };
    case null:
    default:
      return undefined;
  }
}
