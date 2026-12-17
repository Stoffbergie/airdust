import { parseJsonSafe, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { isValidEmailAddress, parseAddressList } from "./rfc822Mbox.ts";

/** Claimed outbox row handed to a transport outside the `BEGIN IMMEDIATE` transaction. */
export interface ClaimedOutboxRow {
  readonly id: string;
  readonly accountId: string;
  readonly accountAddress: string;
  readonly kind: string;
  readonly payload: Record<string, unknown>;
}

/** Terminal delivery status returned by mail or chat outbound send adapters. */
export type OutboxDeliveryOutcome =
  | { readonly status: "confirmed"; readonly providerRef: string }
  | { readonly status: "failed"; readonly reason: string }
  | { readonly status: "uncertain"; readonly reason: string };

/** Normalized mail send fields derived from a claimed outbox row. */
export interface NormalizedMailPayload {
  readonly outboxId: string;
  readonly from: string;
  readonly to: ReadonlyArray<string>;
  readonly cc?: ReadonlyArray<string> | undefined;
  readonly subject: string;
  readonly bodyText: string;
  readonly messageId: string;
  readonly inReplyTo?: string | undefined;
}

interface DraftPolicyRow {
  readonly agent_id: string;
  readonly account_id: string;
  readonly kind: string;
  readonly to_json: string;
  readonly cc_json: string;
}

interface ConnectionPolicyRow {
  readonly id: string;
  readonly token_hash: string;
  readonly account_ids_json: string;
  readonly groups_json: string;
  readonly send_policy: string;
  readonly revoked: number;
  readonly auth_generation: number;
  readonly mac: string;
}

function isKnownCorrespondent(store: StoreDb, accountId: string, email: string): boolean {
  const row = sqlGet<{ readonly hit: number }>(
    store.db,
    `SELECT 1 AS hit FROM identity_endpoints
     WHERE account_id = ? AND lower(value_norm) = lower(?) LIMIT 1`,
    accountId,
    email,
  );
  return row !== undefined;
}

function hasUnknownMailRecipient(
  store: StoreDb,
  draft: DraftPolicyRow,
  payload: Record<string, unknown>,
): boolean {
  const toList = parseJsonSafe<Array<{ readonly email?: unknown }>>(
    typeof payload["toJson"] === "string" ? payload["toJson"] : draft.to_json,
    [],
  );
  const ccList = parseJsonSafe<Array<{ readonly email?: unknown }>>(
    typeof payload["ccJson"] === "string" ? payload["ccJson"] : draft.cc_json,
    [],
  );
  const emails = [...toList, ...ccList]
    .map((entry) => (typeof entry.email === "string" ? entry.email.trim() : ""))
    .filter((e) => e.length > 0);
  return emails.some((addr) => !isKnownCorrespondent(store, draft.account_id, addr));
}

/** Re-verifies agent connection MAC, revocation, account scope, and send_policy inside claim TX. */
export function verifyAgentDraftPolicy(
  store: StoreDb,
  payload: Record<string, unknown>,
): { readonly ok: boolean; readonly reason?: string | undefined } {
  const draftId = typeof payload["draftId"] === "string" ? payload["draftId"] : "";
  if (draftId.length === 0) return { ok: false, reason: "error:missing_draft_id" };
  const draft = sqlGet<DraftPolicyRow>(
    store.db,
    `SELECT agent_id, account_id, kind, to_json, cc_json FROM drafts WHERE id = ?`,
    draftId,
  );
  if (draft === undefined) return { ok: false, reason: "error:draft_not_found" };
  if (draft.agent_id === "local-user") {
    return { ok: true };
  }
  const conn = sqlGet<ConnectionPolicyRow>(
    store.db,
    `SELECT id, token_hash, account_ids_json, groups_json, send_policy, revoked, auth_generation, mac
     FROM connections WHERE id = ?`,
    draft.agent_id,
  );
  if (conn === undefined || conn.revoked === 1) {
    return { ok: false, reason: "error:agent_revoked" };
  }
  const macValid = store.verifyConnectionRecord(
    {
      id: conn.id,
      tokenHash: conn.token_hash,
      accountIdsJson: conn.account_ids_json,
      groupsJson: conn.groups_json,
      sendPolicy: conn.send_policy,
      revoked: conn.revoked,
      authGeneration: conn.auth_generation,
    },
    conn.mac,
  );
  if (!macValid) return { ok: false, reason: "error:agent_mac_invalid" };
  const allowedAccounts = parseJsonSafe<Array<string>>(conn.account_ids_json, []);
  if (!allowedAccounts.includes(draft.account_id)) {
    return { ok: false, reason: "error:agent_account_not_scoped" };
  }
  if (
    draft.kind === "mail" &&
    conn.send_policy === "known-only" &&
    hasUnknownMailRecipient(store, draft, payload)
  ) {
    return { ok: false, reason: "error:send_policy_unknown_recipient" };
  }
  return { ok: true };
}

function resolveReplyRecipients(rawRecipients: string, fallbackSender?: string): Array<string> {
  if (rawRecipients.length > 0) {
    return parseAddressList(rawRecipients);
  }
  if (fallbackSender !== undefined && isValidEmailAddress(fallbackSender)) {
    return [fallbackSender];
  }
  return [];
}

function buildMailReplyPayload(
  store: StoreDb,
  row: ClaimedOutboxRow,
  from: string,
  messageId: string,
): NormalizedMailPayload {
  const inboxId = typeof row.payload["inboxId"] === "string" ? row.payload["inboxId"] : "";
  const rawRecipients =
    typeof row.payload["recipients"] === "string" ? row.payload["recipients"] : "";
  const latest = sqlGet<{
    readonly sender_email: string;
    readonly subject: string;
    readonly global_key: string;
  }>(
    store.db,
    `SELECT i.sender_email, i.subject, i.global_key
     FROM inbox_items ii
     JOIN items i ON i.thread_id = ii.thread_id
     WHERE ii.id = ? AND i.source = 'mail'
     ORDER BY i.created_at DESC LIMIT 1`,
    inboxId,
  );
  const to = resolveReplyRecipients(rawRecipients, latest?.sender_email);
  const baseSubj =
    typeof row.payload["subject"] === "string" && row.payload["subject"].length > 0
      ? row.payload["subject"]
      : (latest?.subject ?? "");
  const subject = /^re:/i.test(baseSubj) ? baseSubj : `Re: ${baseSubj}`;
  const rawInReplyTo =
    typeof row.payload["inReplyTo"] === "string" ? row.payload["inReplyTo"] : latest?.global_key;
  const inReplyTo =
    rawInReplyTo !== undefined && !/^<global-\d+@airdust\.local>$/i.test(rawInReplyTo)
      ? rawInReplyTo
      : undefined;
  return {
    outboxId: row.id,
    from,
    to,
    subject,
    bodyText: typeof row.payload["body"] === "string" ? row.payload["body"] : "",
    messageId,
    inReplyTo,
  };
}

function buildApprovedMailDraftPayload(
  row: ClaimedOutboxRow,
  from: string,
  messageId: string,
): NormalizedMailPayload {
  const toEntries = parseJsonSafe<Array<{ readonly email?: unknown }>>(
    typeof row.payload["toJson"] === "string" ? row.payload["toJson"] : "[]",
    [],
  );
  const ccEntries = parseJsonSafe<Array<{ readonly email?: unknown }>>(
    typeof row.payload["ccJson"] === "string" ? row.payload["ccJson"] : "[]",
    [],
  );
  const paragraphs = parseJsonSafe<Array<string>>(
    typeof row.payload["bodyParagraphsJson"] === "string"
      ? row.payload["bodyParagraphsJson"]
      : "[]",
    [],
  );
  const closing = typeof row.payload["closingText"] === "string" ? row.payload["closingText"] : "";
  return {
    outboxId: row.id,
    from,
    to: toEntries
      .map((e) => (typeof e.email === "string" ? e.email.trim() : ""))
      .filter(isValidEmailAddress),
    cc: ccEntries
      .map((e) => (typeof e.email === "string" ? e.email.trim() : ""))
      .filter(isValidEmailAddress),
    subject: typeof row.payload["subject"] === "string" ? row.payload["subject"] : "",
    bodyText: [...paragraphs, ...(closing.length > 0 ? [closing] : [])].join("\n\n"),
    messageId,
  };
}

function hasUnsupportedAttachments(row: ClaimedOutboxRow): boolean {
  if (row.kind === "mail_new") {
    return (
      Array.isArray(row.payload["attachmentNames"]) &&
      row.payload["attachmentNames"].some((name) => typeof name === "string" && name.length > 0)
    );
  }
  if (row.kind === "agent_draft_approve") {
    const raw =
      typeof row.payload["attachmentsJson"] === "string" ? row.payload["attachmentsJson"] : "[]";
    return parseJsonSafe<Array<unknown>>(raw, []).length > 0;
  }
  return false;
}

/** Builds a normalized mail send payload from a claimed outbox row. */
export function buildMailRequestFromOutbox(
  store: StoreDb,
  row: ClaimedOutboxRow,
): NormalizedMailPayload | { readonly error: string } {
  if (hasUnsupportedAttachments(row)) {
    return { error: "error:attachments_unsupported" };
  }
  const from = row.accountAddress.trim();
  const rawMsgId = row.payload["messageId"];
  const messageId =
    typeof rawMsgId === "string" && rawMsgId.length > 0
      ? rawMsgId
      : `<airdust-${row.id}@${from.split("@")[1] ?? "airdust.local"}>`;

  if (row.kind === "mail_new") {
    return {
      outboxId: row.id,
      from,
      to: parseAddressList(typeof row.payload["to"] === "string" ? row.payload["to"] : ""),
      subject: typeof row.payload["subject"] === "string" ? row.payload["subject"] : "",
      bodyText: typeof row.payload["body"] === "string" ? row.payload["body"] : "",
      messageId,
    };
  }
  if (row.kind === "mail_reply") {
    return buildMailReplyPayload(store, row, from, messageId);
  }
  if (row.kind === "agent_draft_approve" && row.payload["kind"] === "mail") {
    return buildApprovedMailDraftPayload(row, from, messageId);
  }
  return { error: "error:unsupported_mail_kind" };
}
