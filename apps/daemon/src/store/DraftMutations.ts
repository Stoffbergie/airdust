// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";

import { requireMailAddresses, withoutAddresses } from "@airdust/shared/mailAddresses";
import { isSameShownMessage } from "@airdust/shared/mailMessageId";

import { readMailByMessageId } from "../adapters/mail/mailFolderEnvelope.ts";
import { shownFolderMessageId } from "../adapters/mail/mailIdentity.ts";
import { saveQuote } from "../outbox/originalMail.ts";
import { IS_WRITER_REVOKED } from "./AgentDraftQueries.ts";
import type { DraftReplyLink } from "./AgentReplyDraft.ts";
import { takeBackUnsentMail } from "./draftApprovals.ts";
import { insertDraftInboxRow } from "./draftInboxRow.ts";
import { setInboxItemState } from "./InboxMutations.ts";
import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

interface DraftRow {
  readonly id: string;
  readonly closing_text: string;
  readonly claims_json: string;
  readonly to_json: string;
}

function patchDraftRecipients(
  toJson: string,
  removeToEmail?: string,
  addToRecipient?: { readonly name: string; readonly email: string },
): string {
  let toList = parseJsonSafe<
    Array<{
      readonly name: string;
      readonly email: string;
      readonly initials: string;
      readonly tint: string;
      readonly knownCorrespondent: boolean;
    }>
  >(toJson, []);
  if (removeToEmail !== undefined) {
    toList = toList.filter((r) => r.email !== removeToEmail);
  }
  if (addToRecipient !== undefined) {
    const added = requireMailAddresses(addToRecipient.email);
    if (added.length === 0) throw new Error("Add at least one recipient");
    const present = toList.map((r) => r.email);
    for (const { name, address } of withoutAddresses(added, present)) {
      const shownName = name || address;
      const initials = shownName.slice(0, 2).toUpperCase();
      toList.push({
        name: shownName,
        email: address,
        initials,
        tint: "b",
        knownCorrespondent: true,
      });
    }
  }
  return JSON.stringify(toList);
}

/** Updates an existing agent draft's closing text, claim state, or recipients. */
export function updateAgentDraft(
  store: StoreDb,
  options: {
    readonly inboxId: string;
    readonly closingText?: string | undefined;
    readonly toggleClaimId?: string | undefined;
    readonly removeToEmail?: string | undefined;
    readonly addToRecipient?: { readonly name: string; readonly email: string } | undefined;
  },
): void {
  const row = sqlGet<DraftRow>(
    store.db,
    `SELECT id, closing_text, claims_json, to_json FROM drafts
     WHERE inbox_id = ? AND state = 'pending_review'`,
    options.inboxId,
  );
  if (row === undefined) {
    throw new Error("This draft was already approved or discarded");
  }
  const claims = parseJsonSafe<
    Array<{
      readonly id: string;
      readonly sentence: string;
      readonly reason: string;
      readonly removed: boolean;
    }>
  >(row.claims_json, []).map((c) =>
    c.id === options.toggleClaimId ? { ...c, removed: !c.removed } : c,
  );
  const nextToJson = patchDraftRecipients(
    row.to_json,
    options.removeToEmail,
    options.addToRecipient,
  );
  store.db
    .prepare(
      `UPDATE drafts SET closing_text = ?, claims_json = ?, to_json = ?, updated_at = ? WHERE id = ?`,
    )
    .run(
      options.closingText ?? row.closing_text,
      JSON.stringify(claims),
      nextToJson,
      Date.now(),
      row.id,
    );
  store.bumpRevision();
}

interface ApprovableDraftRow {
  readonly id: string;
  readonly inbox_id: string;
  readonly kind: string;
  readonly account_id: string;
  readonly account_address: string;
  readonly subject: string;
  readonly draft_ref: string;
  readonly channel_id: string | null;
  readonly channel_name: string | null;
  readonly to_json: string;
  readonly cc_json: string;
  readonly body_paragraphs_json: string;
  readonly closing_text: string;
  readonly claims_json: string;
  readonly attachments_json: string;
  readonly reply_json: string | null;
  readonly state: string;
  readonly inbox_state: string | null;
  readonly is_agent_revoked: number;
}

function assertDraftRecipients(row: ApprovableDraftRow): void {
  const readAddresses = (json: string) => {
    const entries = parseJsonSafe<Array<{ readonly email: string }>>(json, []);
    return requireMailAddresses(entries.map(({ email }) => email).join(", "));
  };
  if (readAddresses(row.to_json).length === 0) throw new Error("Add at least one recipient");
  readAddresses(row.cc_json);
}

function prepareApproval(store: StoreDb, row: ApprovableDraftRow): void {
  if (row.inbox_state === "deleted") throw new Error("That draft was deleted");
  if (row.is_agent_revoked === 1) throw new Error("The connection that wrote this was revoked");
  if (row.kind === "mail") assertDraftRecipients(row);
  const claims = parseJsonSafe<Array<{ readonly removed: boolean }>>(row.claims_json, []);
  if (claims.some(({ removed }) => !removed)) throw new Error("Remove the unverified claim first");
  if (!takeBackUnsentMail(store, row.inbox_id)) {
    throw new Error("This draft was approved before. Look in Unsent and in Sent for its mail");
  }
}

/** Whether a draft that waits for approval says something else than the text a window shows. */
export function hasDraftChanged(store: StoreDb, inboxId: string, shownText: string): boolean {
  const changed = sqlGet(
    store.db,
    `SELECT 1 FROM drafts WHERE inbox_id = ? AND state = 'pending_review' AND closing_text <> ?`,
    inboxId,
    shownText,
  );
  return changed !== undefined;
}

function approvedDraftPayload(row: ApprovableDraftRow, inboxId: string) {
  const domain = row.account_address.includes("@")
    ? row.account_address.split("@")[1]?.replace(/[^a-zA-Z0-9.-]/g, "") || "airdust.local"
    : "airdust.local";
  const messageId =
    row.kind === "mail" ? `<airdust-${NodeCrypto.randomUUID()}@${domain}>` : undefined;
  return {
    draftId: row.id,
    kind: row.kind,
    inboxId,
    subject: row.subject,
    messageId,
    channelId: row.channel_id ?? undefined,
    channelName: row.channel_name ?? undefined,
    toJson: row.to_json,
    ccJson: row.cc_json,
    bodyParagraphsJson: row.body_paragraphs_json,
    closingText: row.closing_text,
    attachmentsJson: row.attachments_json,
  };
}

/** Quotes the answered mail, also when Apple Mail gave it another number since the draft. */
function saveAnsweredQuote(store: StoreDb, reply: DraftReplyLink) {
  const { answeredItemId, inReplyTo } = reply;
  const dataDir = NodePath.dirname(store.dbPath);
  const quote = saveQuote(store, dataDir, answeredItemId);
  if (quote !== undefined || inReplyTo === undefined) return quote;
  const copyIds = readMailByMessageId(inReplyTo)
    .map(shownFolderMessageId)
    .filter((id) => isSameShownMessage(id, answeredItemId));
  for (const id of copyIds) {
    const copyQuote = saveQuote(store, dataDir, id);
    if (copyQuote !== undefined) return copyQuote;
  }
  return undefined;
}

/** What makes an approved draft go out as a reply, below the mail it answers. */
function buildReplyPayload(store: StoreDb, replyJson: string | null) {
  const reply = parseJsonSafe<DraftReplyLink | undefined>(replyJson, undefined);
  if (reply === undefined) return {};
  return {
    inReplyTo: reply.inReplyTo,
    references: reply.references,
    original: saveAnsweredQuote(store, reply),
  };
}

/**
 * Atomically and idempotently approves a pending draft, snapshotting approved content into
 * `outbox`.
 */
export function stageApproveAgentDraft(
  store: StoreDb,
  inboxId: string,
): { readonly outboxId: string; readonly state: string } | undefined {
  return store.transaction(() => {
    const row = sqlGet<ApprovableDraftRow>(
      store.db,
      `SELECT id, inbox_id, kind, account_id, account_address, subject, draft_ref, channel_id, channel_name,
              to_json, cc_json, body_paragraphs_json, closing_text, claims_json, attachments_json, reply_json, state,
              (SELECT i.state FROM inbox_items i WHERE i.id = d.inbox_id) AS inbox_state,
              ${IS_WRITER_REVOKED} AS is_agent_revoked
       FROM drafts d WHERE inbox_id = ?`,
      inboxId,
    );
    if (row === undefined || row.state !== "pending_review") {
      return undefined;
    }
    prepareApproval(store, row);
    const updated = store.db
      .prepare(
        `UPDATE drafts SET state = 'approved', updated_at = ? WHERE id = ? AND state = 'pending_review'`,
      )
      .run(Date.now(), row.id);
    if (updated.changes === 0) {
      return undefined;
    }
    const hasAttachments = parseJsonSafe<Array<unknown>>(row.attachments_json, []).length > 0;
    const staged = store.stageOutboxAction({
      opId: `approve-${row.id}-${String(Date.now())}-${NodeCrypto.randomUUID().slice(0, 6)}`,
      accountId: row.account_id,
      accountAddress: row.account_address,
      kind: "agent_draft_approve",
      summary: `Approve ${row.draft_ref} (${row.subject})`,
      payload: {
        ...approvedDraftPayload(row, inboxId),
        ...buildReplyPayload(store, row.reply_json),
      },
      forceNoSend: row.kind !== "mail" || hasAttachments,
    });
    setInboxItemState(store, { id: inboxId, state: "settled" });
    return { outboxId: staged.id, state: staged.state };
  });
}

function formatInitialRecipientJson(name: string, email: string): string {
  return JSON.stringify([
    { name, email, initials: name.slice(0, 2).toUpperCase(), tint: "d", knownCorrespondent: true },
  ]);
}

/** Creates a local agent draft from the Compose modal and surfaces it in Unified Inbox. */
export function createLocalAgentDraft(
  store: StoreDb,
  options: {
    readonly target: string;
    readonly subject: string;
    readonly body: string;
    readonly accountId?: string | undefined;
    readonly accountAddress: string;
  },
): string {
  const short = NodeCrypto.randomUUID().slice(-12);
  const inboxId = `draft-local-${short}`;
  const draftId = `dr-${short}`;
  const draftRef = `airdust:draft/${short}`;
  const now = Date.now();
  const recipientName = options.target.split("<")[0]?.trim() || options.target;
  const recipientEmail = /<([^>]+)>/.exec(options.target)?.[1] ?? options.target;
  const accountId = options.accountId ?? `mail:${options.accountAddress}`;
  const subject = options.subject || options.body.slice(0, 60);

  store.db
    .prepare(
      `INSERT INTO drafts(
         id, inbox_id, draft_ref, kind, account_id, account_address, agent_id, agent_name,
         agent_client, created_time, subject, to_json, body_paragraphs_json, closing_text, state, updated_at
       ) VALUES (?, ?, ?, 'mail', ?, ?, 'local-user', 'You', 'Airdust', 'Just now', ?, ?, '[]', ?, 'pending_review', ?)`,
    )
    .run(
      draftId,
      inboxId,
      draftRef,
      accountId,
      options.accountAddress,
      subject,
      formatInitialRecipientJson(recipientName, recipientEmail),
      options.body,
      now,
    );
  insertDraftInboxRow(store, {
    inboxId,
    accountId,
    accountAddress: options.accountAddress,
    draftId,
    draftRef,
    agentClient: "Airdust",
    recipientName,
    subject,
    body: options.body,
    now,
  });
  store.bumpRevision();
  return inboxId;
}
