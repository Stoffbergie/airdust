// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { WrittenText } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { parseJsonSafe, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { stageChatDraft } from "../../agents/store/drafts/AgentChatDraft.ts";
import { IS_WRITER_REVOKED } from "../../agents/store/drafts/AgentDraftQueries.ts";
import { takeBackUnsentMail } from "../../agents/store/drafts/draftApprovals.ts";
import { stageEventDraft } from "../../agents/store/drafts/EventDraftApproval.ts";
import { insertDraftInboxRow } from "../../inbox/store/draftInboxRow.ts";
import { setInboxItemState } from "../../inbox/store/InboxMutations.ts";
import type { SignedMail } from "../../outbox/mail/mailSignature.ts";
import { hasUnsavedFiles } from "../../outbox/outgoingFiles.ts";
import { readWritten } from "../../outbox/writtenContent.ts";
import {
  type ApprovableDraftRow,
  approvedDraftPayload,
  assertDraftRecipients,
  buildDraftReplyPayload,
  type EditableDraftRow,
  findMailConversationInboxId,
  patchDraftRecipients,
} from "./draftReplyPayload.ts";

function toSignatureFlag(value: boolean | undefined): number | null {
  if (value === undefined) return null;
  return value ? 1 : 0;
}

function serializeClosingWritten(
  current: string | null,
  closingText: string | undefined,
  closingWritten: WrittenText | null | undefined,
): string | null {
  if (closingWritten === null) return null;
  if (closingWritten !== undefined) return JSON.stringify(closingWritten);
  return closingText !== undefined ? null : current;
}

interface UpdateDraftOptions {
  readonly inboxId: string;
  readonly closingText?: string | undefined;
  readonly closingWritten?: WrittenText | null | undefined;
  readonly withSignature?: boolean | undefined;
  readonly toggleClaimId?: string | undefined;
  readonly removeToEmail?: string | undefined;
  readonly addToRecipient?: { readonly name: string; readonly email: string } | undefined;
  /** How often its connection had changed the draft that the text was written over. */
  readonly shownEdits?: number | undefined;
}

function toggleDraftClaims(claimsJson: string, toggleClaimId?: string): string {
  const claims = parseJsonSafe<
    Array<{
      readonly id: string;
      readonly sentence: string;
      readonly reason: string;
      readonly removed: boolean;
    }>
  >(claimsJson, []);
  return JSON.stringify(
    claims.map((c) => (c.id === toggleClaimId ? { ...c, removed: !c.removed } : c)),
  );
}

/** Updates an existing agent draft's closing text, claim state, signature choice, or recipients. */
export function updateAgentDraft(store: StoreDb, options: UpdateDraftOptions): void {
  const row = sqlGet<EditableDraftRow>(
    store.db,
    `SELECT id, agent_id, account_id, kind, closing_text, closing_written_json, agent_edits,
            with_signature, claims_json, to_json
     FROM drafts WHERE inbox_id = ? AND state = 'pending_review'`,
    options.inboxId,
  );
  if (row === undefined) {
    throw new KnownFailure("This draft was already approved or discarded");
  }
  const { closingText, shownEdits = row.agent_edits } = options;
  if (closingText !== undefined && shownEdits !== row.agent_edits) {
    throw new KnownFailure("This draft was just changed. Look at it and write yours again");
  }
  const nextToJson = patchDraftRecipients(row, options.removeToEmail, options.addToRecipient);
  const nextWrittenJson = serializeClosingWritten(
    row.closing_written_json,
    options.closingText,
    options.closingWritten,
  );
  const nextWithSignature = toSignatureFlag(options.withSignature) ?? row.with_signature;
  store.db
    .prepare(
      `UPDATE drafts
       SET closing_text = ?1, closing_written_json = ?2, with_signature = ?3, claims_json = ?4,
           to_json = ?5, is_text_changed_here = is_text_changed_here OR closing_text <> ?1
             OR closing_written_json IS NOT ?2, updated_at = ?6
       WHERE id = ?7`,
    )
    .run(
      options.closingText ?? row.closing_text,
      nextWrittenJson,
      nextWithSignature,
      toggleDraftClaims(row.claims_json, options.toggleClaimId),
      nextToJson,
      Date.now(),
      row.id,
    );
  store.bumpRevision();
}

function prepareApproval(store: StoreDb, row: ApprovableDraftRow): void {
  if (row.inbox_state === "deleted") throw new KnownFailure("That draft was deleted");
  if (row.is_agent_revoked === 1)
    throw new KnownFailure("The connection that wrote this was revoked");
  if (row.kind === "mail") assertDraftRecipients(row);
  const claims = parseJsonSafe<Array<{ readonly removed: boolean }>>(row.claims_json, []);
  if (claims.some(({ removed }) => !removed))
    throw new KnownFailure("Remove the unverified claim first");
  if (!takeBackUnsentMail(store, row.inbox_id)) {
    throw new KnownFailure(
      "This draft was approved before. Look in Unsent and in Sent for its mail",
    );
  }
}

/** A draft as a window shows it. */
interface ShownDraft {
  readonly text: string;
  readonly written?: WrittenText | undefined;
  /** How often its connection had changed it by then. */
  readonly agentEdits?: number | undefined;
}

/** Whether a draft that waits for approval is another one by now than a window shows. */
export function hasDraftChanged(store: StoreDb, inboxId: string, shown: ShownDraft): boolean {
  const row = sqlGet<{
    readonly closing_text: string;
    readonly closing_written_json: string | null;
    readonly agent_edits: number;
  }>(
    store.db,
    `SELECT closing_text, closing_written_json, agent_edits FROM drafts
     WHERE inbox_id = ? AND state = 'pending_review'`,
    inboxId,
  );
  if (row === undefined) return false;
  if (row.closing_text !== shown.text) return true;
  if (row.agent_edits !== (shown.agentEdits ?? 0)) return true;
  const savedWritten = readWritten(parseJsonSafe(row.closing_written_json, undefined));
  return JSON.stringify(savedWritten ?? null) !== JSON.stringify(shown.written ?? null);
}

interface ApproveDraftOptions {
  readonly sign?: (accountId: string) => SignedMail;
  readonly closingWritten?: WrittenText | undefined;
  readonly withSignature?: boolean | undefined;
  /** The connection that wrote it sends it, and nobody looked at it. */
  readonly isSentByAgent?: boolean | undefined;
}

function queryApprovableDraft(store: StoreDb, inboxId: string): ApprovableDraftRow | undefined {
  return sqlGet<ApprovableDraftRow>(
    store.db,
    `SELECT id, inbox_id, kind, account_id, account_address, subject, draft_ref, channel_id,
            to_json, cc_json, body_paragraphs_json, closing_text, closing_written_json, claims_json,
            attachments_json, reply_json, event_json, state,
            (SELECT i.state FROM inbox_items i WHERE i.id = d.inbox_id) AS inbox_state,
            (SELECT i.thread_id FROM inbox_items i WHERE i.id = d.inbox_id) AS inbox_thread_id,
            ${IS_WRITER_REVOKED} AS is_agent_revoked
     FROM drafts d WHERE inbox_id = ?`,
    inboxId,
  );
}

function buildApprovedOutboxPayload(
  store: StoreDb,
  row: ApprovableDraftRow,
  inboxId: string,
  options?: ApproveDraftOptions,
) {
  const { payload: replyPayload, reply } = buildDraftReplyPayload(
    store,
    row.account_id,
    row.reply_json,
    row.inbox_thread_id,
  );
  const signed = options?.sign ? options.sign(row.account_id) : {};
  const closingWritten =
    readWritten(parseJsonSafe(row.closing_written_json, undefined)) ?? options?.closingWritten;
  const payload = {
    ...approvedDraftPayload(row, inboxId),
    ...(closingWritten === undefined ? {} : { closingWritten }),
    ...replyPayload,
    ...signed,
    ...(options?.isSentByAgent === true ? { sentByAgent: 1 } : {}),
  };
  return { payload, threadId: replyPayload.threadId, reply };
}

/**
 * Atomically and idempotently approves a pending draft, snapshotting approved content into
 * `outbox`.
 */
export function stageApproveAgentDraft(
  store: StoreDb,
  inboxId: string,
  options?: ApproveDraftOptions,
):
  | { readonly outboxId: string; readonly state: string; readonly mailInboxId?: string }
  | undefined {
  return store.transaction(() => {
    const row = queryApprovableDraft(store, inboxId);
    if (row === undefined || row.state !== "pending_review") return undefined;
    prepareApproval(store, row);
    const updated = store.db
      .prepare(
        `UPDATE drafts SET state = 'approved',
           with_signature = coalesce(?, with_signature), updated_at = ?
         WHERE id = ? AND state = 'pending_review'`,
      )
      .run(toSignatureFlag(options?.withSignature), Date.now(), row.id);
    if (updated.changes === 0) return undefined;
    if (row.kind === "chat") {
      const queued = stageChatDraft(store, row, options);
      setInboxItemState(store, { id: inboxId, state: "settled" });
      return { outboxId: queued.id, state: queued.state };
    }
    if (row.kind === "event") {
      const { outboxId, state } = stageEventDraft(store, row, options);
      setInboxItemState(store, { id: inboxId, state: "settled" });
      return { outboxId, state };
    }
    const { payload, threadId, reply } = buildApprovedOutboxPayload(store, row, inboxId, options);
    const staged = store.stageOutboxAction({
      opId: `approve-${row.id}-${String(Date.now())}-${NodeCrypto.randomUUID().slice(0, 6)}`,
      accountId: row.account_id,
      accountAddress: row.account_address,
      kind: "agent_draft_approve",
      summary: `Approve ${row.draft_ref} (${row.subject})`,
      payload,
      forceNoSend: hasUnsavedFiles(row.attachments_json),
    });
    setInboxItemState(store, { id: inboxId, state: "settled" });
    const mailInboxId = findMailConversationInboxId(store, row.account_id, threadId, reply);
    return mailInboxId === undefined
      ? { outboxId: staged.id, state: staged.state }
      : { outboxId: staged.id, state: staged.state, mailInboxId };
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
