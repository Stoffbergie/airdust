import type { DatabaseSync } from "node:sqlite";

import type { ChatDeliveryView, UnsentState } from "@airdust/contracts";

import { sqlGet } from "../../../../store/queryRows.ts";
import { findUnquotedWay, findUnsentReason } from "../../../appModules.ts";
import { isBehindUnsentPartSql } from "../../../outbox/outboxLanes.ts";
import {
  ANSWERED_MEANWHILE,
  LOOKING_FOR_ANSWERS,
  NOT_LOOKED_AT,
  WAITING_FOR_NETWORK,
  WAITS_FOR_NETWORK_SQL,
} from "../../../outbox/waitReasons.ts";

/** Outbox states of a message that was not delivered, as an SQL list. */
const UNSENT_STATES_SQL = `'staged_no_send', 'failed'`;

/**
 * Start of an SQL query on `unsent`, the messages that were written here and were not delivered or
 * wait for a connection. They are collected once for all chats, starting from the outbox, which is
 * far smaller than `items`.
 */
export const WITH_UNSENT_SQL = `WITH unsent AS MATERIALIZED (
  SELECT i.rowid AS row, i.container_id, i.parent_item_id, i.created_at, u.is_waiting
  FROM (SELECT op_id, state, ${WAITS_FOR_NETWORK_SQL} AS is_waiting FROM outbox) u
  CROSS JOIN items i ON i.id = u.op_id
  WHERE u.is_waiting OR u.state IN (${UNSENT_STATES_SQL}))`;

/** Reads the smallest `is_waiting` of some unsent messages: one that failed says more. */
export function readUnsentState(isWaiting: number | null): UnsentState | undefined {
  if (isWaiting === null) return undefined;
  return isWaiting === 1 ? "waiting" : "not_sent";
}

const FAILURE_REASONS: Record<string, string> = {
  agent_account_not_scoped: "The agent that wrote this may no longer use this account.",
  agent_mac_invalid: "The agent that wrote this was changed outside Airdust.",
  agent_revoked: "The agent that wrote this has no access any more.",
  account_disabled: "This account is turned off in Settings.",
  channel_disabled: "This channel is turned off in Settings.",
  attachments_unsupported: "Files cannot be sent from here yet.",
  denied: "The sign-in could not be read.",
  blocked_file_type: "Files of this kind are not allowed here.",
  file_not_shared: "A file could not be shared with everyone here, so nothing was sent.",
  file_missing: "One of its files is no longer available.",
  file_type_not_allowed: "Files of this kind are not allowed here.",
  file_upload_size_restricted: "One of its files is too large.",
  file_uploads_disabled: "Files are not allowed here.",
  file_uploads_except_images_disabled: "Only pictures are allowed here.",
  http_403: "You are not allowed to post here.",
  http_413: "The message is too long.",
  is_archived: "This channel is archived.",
  left_waiting: "Airdust was updated before this went out.",
  msg_too_long: "The message is too long.",
  not_arrived: "It did not arrive.",
  not_in_channel: "You are not in this channel.",
  offline: "There is no connection.",
  onedrive_signed_out:
    "Teams is not signed in to your OneDrive any more. Open a file from a chat in Teams, then try again.",
  part_left_out: "The part of the message before it was stopped.",
  quote_gone: "The message you replied to is gone. Send again to leave out the quote.",
  rate_limited: "Too many messages were sent at once.",
  refused: "This account may not post here.",
  restricted_action: "You are not allowed to post here.",
  sending_off: "Sending was turned off.",
  sign_in_failed: "Airdust could not sign in to Teams.",
  signed_out: "The sign-in has expired.",
  storage_limit_reached: "The workspace has no room left for files.",
  upload_failed: "A file could not be uploaded.",
  upload_refused: "A file could not be uploaded.",
};

/** For a message WhatsApp may have in a conversation that Airdust cannot read. */
export const LOOK_IN_WHATSAPP = "look_in_whatsapp";
/** For a message WhatsApp may have, while nothing in it can be read. */
export const CANNOT_LOOK = "cannot_look";

const HELD_REASONS: Record<string, string> = {
  "": "Sending is off.",
  [ANSWERED_MEANWHILE]: "Someone wrote here before this went out.",
  [NOT_LOOKED_AT]: "Airdust could not check whether someone wrote here since.",
};

const WAITING_REASONS = new Set<string | null>([WAITING_FOR_NETWORK, LOOKING_FOR_ANSWERS]);

function describeFailure(
  providerRef: string | null,
): Pick<ChatDeliveryView, "reason" | "refusalCode" | "withoutQuote"> {
  if (providerRef?.startsWith("error:") === false) return { reason: providerRef };
  const code = (providerRef ?? "").replace(/^error:/, "");
  const reason = FAILURE_REASONS[code] ?? findUnsentReason(code);
  if (reason !== undefined) return { reason, withoutQuote: findUnquotedWay(code) };
  const refusalCode = /^\w+$/.test(code) ? code : "no code";
  return { reason: "Airdust did not expect this", refusalCode };
}

/** Says why something did not go out, as one sentence for whoever wrote it. */
export function describeNotSent(providerRef: string | null): string {
  const held = HELD_REASONS[providerRef ?? ""];
  const reason = held ?? describeFailure(providerRef).reason ?? "";
  const words = reason.replaceAll("_", " ").replace(/\.$/, "");
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

function readDeliveryFlags(row: {
  readonly outbox_send_id?: string | null | undefined;
  readonly outbox_has_uploads?: number | null | undefined;
  readonly outbox_is_shared?: number | null | undefined;
}) {
  return {
    ...(typeof row.outbox_send_id === "string" && { sendId: row.outbox_send_id }),
    ...(row.outbox_has_uploads === 1 && { hasUploadedFiles: true as const }),
    ...(row.outbox_is_shared === 1 && { isShared: true as const }),
  };
}

/** What the outbox has about a stored message. */
export interface ChatOutboxRow {
  readonly outbox_id: string | null;
  readonly outbox_send_id?: string | null | undefined;
  readonly outbox_state: string | null;
  readonly outbox_ref: string | null;
  readonly outbox_has_uploads?: number | null | undefined;
  readonly outbox_is_shared?: number | null | undefined;
}

/**
 * Tells how far a message written here has come, or nothing once it was delivered. One that nobody
 * knows of whether it arrived counts as on its way, as Airdust finds out by itself.
 */
export function describeChatDelivery(row: ChatOutboxRow): ChatDeliveryView | undefined {
  const outboxId = row.outbox_id;
  if (outboxId === null) return undefined;
  const extra = readDeliveryFlags(row);
  switch (row.outbox_state) {
    case "pending_undo": {
      const state = WAITING_REASONS.has(row.outbox_ref) ? "waiting" : "sending";
      return { outboxId, state, ...extra };
    }
    case "dispatching":
    case "uncertain":
      return { outboxId, state: "sending", ...extra };
    case "staged_no_send":
      return { outboxId, state: "held", reason: HELD_REASONS[row.outbox_ref ?? ""], ...extra };
    case "failed":
      return { outboxId, state: "failed", ...describeFailure(row.outbox_ref), ...extra };
    case null:
    default:
      return undefined;
  }
}

/**
 * Tells how far a message has come, where one that is on its way can also wait for a part before it
 * that was not sent.
 */
export function describeShownDelivery(
  db: DatabaseSync,
  row: ChatOutboxRow,
): ChatDeliveryView | undefined {
  const delivery = describeChatDelivery(row);
  if (delivery?.state !== "sending") return delivery;
  const stuck = sqlGet(
    db,
    `SELECT 1 FROM outbox WHERE id = ? AND state = 'pending_undo'
       AND ${isBehindUnsentPartSql("outbox")}`,
    delivery.outboxId,
  );
  return stuck === undefined ? delivery : { ...delivery, state: "waiting" };
}
