// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import { setInboxItemState } from "./InboxMutations.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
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
    toList.push({
      name: addToRecipient.name,
      email: addToRecipient.email,
      initials: addToRecipient.name.slice(0, 2).toUpperCase(),
      tint: "b",
      knownCorrespondent: true,
    });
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
    `SELECT id, closing_text, claims_json, to_json FROM drafts WHERE inbox_id = ?`,
    options.inboxId,
  );
  if (row === undefined) {
    return;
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
  readonly attachments_json: string;
  readonly state: string;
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
      `SELECT id, kind, account_id, account_address, subject, draft_ref, channel_id, channel_name,
              to_json, cc_json, body_paragraphs_json, closing_text, attachments_json, state
       FROM drafts WHERE inbox_id = ?`,
      inboxId,
    );
    if (row === undefined || row.state !== "pending_review") {
      return undefined;
    }
    const updated = store.db
      .prepare(
        `UPDATE drafts SET state = 'approved', updated_at = ? WHERE id = ? AND state = 'pending_review'`,
      )
      .run(Date.now(), row.id);
    if (updated.changes === 0) {
      return undefined;
    }
    const domain = row.account_address.includes("@")
      ? row.account_address.split("@")[1]?.replace(/[^a-zA-Z0-9.-]/g, "") || "airdust.local"
      : "airdust.local";
    const messageId =
      row.kind === "mail" ? `<airdust-${NodeCrypto.randomUUID()}@${domain}>` : undefined;
    const hasAttachments = parseJsonSafe<Array<unknown>>(row.attachments_json, []).length > 0;
    const staged = store.stageOutboxAction({
      opId: `approve-${row.id}-${String(Date.now())}-${NodeCrypto.randomUUID().slice(0, 6)}`,
      accountId: row.account_id,
      accountAddress: row.account_address,
      kind: "agent_draft_approve",
      summary: `Approve ${row.draft_ref} (${row.subject})`,
      payload: {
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
      },
      forceNoSend: row.kind !== "mail" || hasAttachments,
    });
    setInboxItemState(store, { id: inboxId, state: "settled" });
    return { outboxId: staged.id, state: staged.state };
  });
}

function readDraftApprovals(
  store: StoreDb,
  inboxId: string,
): Array<{ readonly id: string; readonly state: string }> {
  return sqlAll(
    store.db,
    `SELECT id, state FROM outbox
     WHERE kind = 'agent_draft_approve' AND json_extract(payload_json, '$.inboxId') = ?`,
    inboxId,
  );
}

/** Has an approved draft wait for approval again, unless its mail went out or still may. */
export function reopenUnsentDraft(store: StoreDb, inboxId: string): void {
  const isUnsent = readDraftApprovals(store, inboxId).every(
    (approval) => approval.state === "failed" || approval.state === "cancelled",
  );
  if (!isUnsent) return;
  store.db
    .prepare(
      `UPDATE drafts SET state = 'pending_review', updated_at = ?
       WHERE inbox_id = ? AND state = 'approved'`,
    )
    .run(Date.now(), inboxId);
}

/** Stops the mail of an approved draft that has not gone out yet and lets the draft wait again. */
export function withdrawApprovedDraft(store: StoreDb, inboxId: string): void {
  for (const approval of readDraftApprovals(store, inboxId)) {
    if (approval.state === "dispatching") throw new Error("That mail is already being sent");
    store.cancelOutboxEntry(approval.id);
  }
  reopenUnsentDraft(store, inboxId);
}

function insertDraftInboxRow(
  store: StoreDb,
  meta: {
    readonly inboxId: string;
    readonly accountId: string;
    readonly accountAddress: string;
    readonly draftId: string;
    readonly draftRef: string;
    readonly recipientName: string;
    readonly subject: string;
    readonly body: string;
    readonly now: number;
  },
): void {
  store.db
    .prepare(
      `INSERT INTO inbox_items(
         id, account_id, account_label, source, kind, target_id, thread_id, draft_ref, agent_client,
         sender, title, snippet, time_label, group_label, arrived_at, initials, tint, state, unread, flagged
       ) VALUES (?, ?, ?, 'mail', 'agent', ?, ?, ?, 'Airdust', ?, ?, ?, 'Just now', 'Today', ?, ?, 'd', 'open', 1, 0)`,
    )
    .run(
      meta.inboxId,
      meta.accountId,
      meta.accountAddress,
      meta.draftId,
      meta.draftId,
      meta.draftRef,
      `Draft · ${meta.recipientName}`,
      meta.subject,
      meta.body.slice(0, 140),
      meta.now,
      meta.recipientName.slice(0, 2).toUpperCase(),
    );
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
  const short = NodeCrypto.randomUUID().slice(0, 4);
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
    recipientName,
    subject,
    body: options.body,
    now,
  });
  store.bumpRevision();
  return inboxId;
}
