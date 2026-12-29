import type { AgentSendPolicy } from "@airdust/contracts";

import { hasMailFrom, hasWrittenTo } from "../adapters/mail/peopleWrittenTo.ts";
import {
  hasValidSignature,
  readSignedRights,
  type SignedConnectionRow,
} from "../store/AgentConnectionQueries.ts";
import { isChatWithSelf } from "../store/chatWithSelf.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { isAnswered } from "./alreadyAnswered.ts";
import type { ClaimedOutboxRow } from "./outboxPolicy.ts";

/** A message in the outbox, with what its permission to go out depends on. */
export type OutgoingMessage = Pick<ClaimedOutboxRow, "id" | "accountId" | "kind" | "payload">;

interface DraftPolicyRow {
  readonly agent_id: string;
  readonly account_id: string;
  readonly kind: string;
  readonly to_json: string;
  readonly cc_json: string;
  readonly reply_json: string | null;
  readonly channel_id: string | null;
}

/** Whether the account has had a message from this address, or the owner wrote to it. */
export function isKnownCorrespondent(store: StoreDb, accountId: string, email: string): boolean {
  const row = sqlGet<{ readonly hit: number }>(
    store.db,
    `SELECT 1 AS hit FROM identity_endpoints
     WHERE account_id = ? AND lower(value_norm) = lower(?) LIMIT 1`,
    accountId,
    email,
  );
  return (
    row !== undefined || hasMailFrom(accountId, email) || hasOwnerWrittenTo(store, accountId, email)
  );
}

/** The mails that connections sent by themselves, which do not make anybody known to the owner. */
function listMailsOfAgents(store: StoreDb): Array<string> {
  return sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT payload_json ->> '$.messageId' AS id FROM outbox
     WHERE kind = 'agent_draft_approve' AND payload_json ->> '$.sentByAgent' = 1
       AND payload_json ->> '$.messageId' IS NOT NULL`,
  ).map(({ id }) => id);
}

function hasOwnerWrittenTo(store: StoreDb, accountId: string, address: string): boolean {
  return hasWrittenTo(accountId, address, listMailsOfAgents(store));
}

/**
 * Whether a connection may answer an address without asking: one the owner wrote to before, or with
 * the wider choice one that wrote to them.
 */
export function mayAnswerByItself(
  store: StoreDb,
  sendPolicy: AgentSendPolicy,
  accountId: string,
  address: string,
): boolean {
  return sendPolicy === "any"
    ? isKnownCorrespondent(store, accountId, address)
    : hasOwnerWrittenTo(store, accountId, address);
}

/**
 * Whether a connection may answer in a chat without asking: one the owner wrote in before, so that
 * the people in it are known, or with the wider choice any, as somebody wrote what it answers. What
 * a connection sent there by itself does not make anybody known. The person themselves always is.
 */
export function mayAnswerInChat(
  store: StoreDb,
  sendPolicy: AgentSendPolicy,
  channelId: string,
): boolean {
  if (sendPolicy === "any" || isChatWithSelf(store, channelId)) return true;
  const own = sqlGet(
    store.db,
    `SELECT 1 FROM items i
     WHERE i.container_id = ? AND (i.flags_mask & 8) != 0 AND i.id NOT LIKE 'msg-local-%'
       AND NOT EXISTS (SELECT 1 FROM outbox o
         WHERE o.state = 'confirmed' AND o.payload_json ->> '$.sentByAgent' = 1
           AND i.id LIKE '%' || substr(o.provider_ref, instr(o.provider_ref, ':')))
     LIMIT 1`,
    channelId,
  );
  return own !== undefined;
}

function readDraftReceivers(
  draft: DraftPolicyRow,
  payload: Record<string, unknown>,
): Array<string> {
  const toList = parseJsonSafe<Array<{ readonly email?: unknown }>>(
    typeof payload["toJson"] === "string" ? payload["toJson"] : draft.to_json,
    [],
  );
  const ccList = parseJsonSafe<Array<{ readonly email?: unknown }>>(
    typeof payload["ccJson"] === "string" ? payload["ccJson"] : draft.cc_json,
    [],
  );
  return [...toList, ...ccList]
    .map((entry) => (typeof entry.email === "string" ? entry.email.trim() : ""))
    .filter((e) => e.length > 0);
}

/** Says why a draft the person approved may not go out, or nothing when it may. */
function refuseApproved(
  store: StoreDb,
  conn: SignedConnectionRow,
  draft: DraftPolicyRow,
  { payload }: OutgoingMessage,
): string | undefined {
  if (draft.kind !== "mail" || conn.send_policy !== "known-only") return undefined;
  const isKnown = (address: string) => isKnownCorrespondent(store, draft.account_id, address);
  return readDraftReceivers(draft, payload).every(isKnown)
    ? undefined
    : "error:send_policy_unknown_recipient";
}

/** Whether the message this answers got another answer, or cannot be told any more. */
function isOvertaken(store: StoreDb, { id, accountId, payload }: OutgoingMessage): boolean {
  const read = (key: string) => (typeof payload[key] === "string" ? payload[key] : undefined);
  const answeredItemId = read("answeredItemId");
  if (answeredItemId === undefined) return true;
  const place = {
    threadId: read("threadId"),
    channelId: read("channelId"),
    parentId: read("parentId"),
  };
  return isAnswered(store, { accountId, ...place, answeredItemId }, id);
}

/** Whether everybody who gets this reply may be answered without asking. */
function mayAnswerReceivers(
  store: StoreDb,
  sendPolicy: AgentSendPolicy,
  draft: DraftPolicyRow,
  payload: Record<string, unknown>,
): boolean {
  if (draft.kind === "chat") {
    const isSameChat = draft.channel_id !== null && payload["channelId"] === draft.channel_id;
    return isSameChat && mayAnswerInChat(store, sendPolicy, draft.channel_id);
  }
  const receivers = readDraftReceivers(draft, payload);
  const { sender = "" } = parseJsonSafe<{ readonly sender?: string }>(draft.reply_json ?? "{}", {});
  const isAllowed = (address: string) =>
    mayAnswerByItself(store, sendPolicy, draft.account_id, address);
  return receivers.length > 0 && [sender, ...receivers].every(isAllowed);
}

/**
 * Says why a reply that nobody approved may not go out, or nothing when it may. It is asked each
 * time such a reply is about to go out, and depends on nothing that was found out before.
 */
function refuseUnapproved(
  store: StoreDb,
  conn: SignedConnectionRow,
  draft: DraftPolicyRow,
  message: OutgoingMessage,
): string | undefined {
  const { write, sendPolicy } = readSignedRights(conn);
  if (!write.includes(draft.account_id)) return "error:agent_may_not_send";
  if (!mayAnswerReceivers(store, sendPolicy, draft, message.payload)) {
    return "error:agent_unknown_recipient";
  }
  return isOvertaken(store, message) ? "error:agent_already_answered" : undefined;
}

/** Re-verifies agent connection MAC, revocation, account scope, and send_policy inside claim TX. */
export function verifyAgentDraftPolicy(
  store: StoreDb,
  message: OutgoingMessage,
): { readonly ok: boolean; readonly reason?: string | undefined } {
  const { payload } = message;
  const draftId = typeof payload["draftId"] === "string" ? payload["draftId"] : "";
  if (draftId.length === 0) return { ok: false, reason: "error:missing_draft_id" };
  const draft = sqlGet<DraftPolicyRow>(
    store.db,
    `SELECT agent_id, account_id, kind, to_json, cc_json, reply_json, channel_id
     FROM drafts WHERE id = ?`,
    draftId,
  );
  if (draft === undefined) return { ok: false, reason: "error:draft_not_found" };
  if (draft.agent_id === "local-user") {
    return { ok: true };
  }
  const conn = sqlGet<SignedConnectionRow>(
    store.db,
    `SELECT id, token_hash, account_ids_json, groups_json, send_policy, revoked, auth_generation, mac
     FROM connections WHERE id = ?`,
    draft.agent_id,
  );
  if (conn === undefined || conn.revoked === 1) {
    return { ok: false, reason: "error:agent_revoked" };
  }
  if (!hasValidSignature(store, conn)) return { ok: false, reason: "error:agent_mac_invalid" };
  const allowedAccounts = parseJsonSafe<Array<string>>(conn.account_ids_json, []);
  if (!allowedAccounts.includes(draft.account_id)) {
    return { ok: false, reason: "error:agent_account_not_scoped" };
  }
  const refuse = payload["sentByAgent"] === 1 ? refuseUnapproved : refuseApproved;
  const reason = refuse(store, conn, draft, message);
  return reason === undefined ? { ok: true } : { ok: false, reason };
}
