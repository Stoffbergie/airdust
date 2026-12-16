import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { readEmlxFile } from "./mail/emlxParser.ts";
import {
  captureSparseMailSnapshot,
  diffSparseMailSnapshots,
  findEnvelopeIndex,
  type MailEnvelopeRecord,
  readMailEnvelopes,
  type SparseMailSnapshot,
} from "./mail/envelopeReader.ts";
import {
  ensureMailAccount,
  formatDayGroup,
  formatShortTime,
  makeThreadAndInboxIds,
  personMeta,
} from "./mail/mailSyncHelpers.ts";

const lastMailSnapshots = new WeakMap<StoreDb, SparseMailSnapshot>();

function ingestMailAttachments(
  store: StoreDb,
  env: MailEnvelopeRecord,
  parsedEmlx: ReturnType<typeof readEmlxFile>,
  isFixture: boolean,
): void {
  if (parsedEmlx === undefined) {
    return;
  }
  const itemId = `mail-row-${String(env.rowId)}`;
  const { threadId, inboxId } = makeThreadAndInboxIds(env, isFixture);
  for (const att of parsedEmlx.attachments) {
    const sizeBytes = isFixture ? Math.max(att.sizeBytes, 1_843_200) : att.sizeBytes;
    store.db
      .prepare(
        `INSERT OR REPLACE INTO attachments(
           id, account_id, source, item_id, thread_id, filename, mime_type, size_bytes,
           is_inline, is_downloaded, preview_pages, preview_title, created_at
         ) VALUES (?, ?, 'mail', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        `att-${String(env.rowId)}-${att.partId}`,
        env.accountId,
        itemId,
        threadId,
        att.filename,
        att.mimeType,
        sizeBytes,
        att.isInline ? 1 : 0,
        att.isDownloaded ? 1 : 0,
        isFixture && att.mimeType.includes("pdf") ? 14 : null,
        isFixture && att.mimeType.includes("pdf") ? env.subject : null,
        env.dateReceivedMs,
      );
    store.indexEntityTrigram({
      accountId: env.accountId,
      label: att.filename,
      sub: att.mimeType,
      kind: "attachment",
      targetSection: "inbox",
      targetId: inboxId,
    });
  }
}

function ingestSingleMailEnvelope(
  store: StoreDb,
  env: MailEnvelopeRecord,
  isFixture: boolean,
): void {
  const accountId = ensureMailAccount(store, env.accountId, env.accountAddress, isFixture);
  const meta = personMeta(env.senderEmail, env.senderName, isFixture);
  const { threadId } = makeThreadAndInboxIds(env, isFixture);
  const itemId = `mail-row-${String(env.rowId)}`;
  const isSelf = env.senderEmail.toLowerCase() === env.accountAddress.toLowerCase();
  const parsedEmlx = env.emlxPath !== undefined ? readEmlxFile(env.emlxPath) : undefined;
  const bodyText = parsedEmlx?.textBody || env.summary;

  store.db
    .prepare(
      `INSERT OR REPLACE INTO identity_endpoints(
         account_id, source, subject_id, kind, value_norm, display_name, initials, tint, avatar_url, is_self, presence
       ) VALUES (?, 'mail', ?, 'email', ?, ?, ?, ?, ?, ?, 'unknown')`,
    )
    .run(
      accountId,
      env.senderEmail.toLowerCase(),
      env.senderEmail.toLowerCase(),
      env.senderName,
      meta.initials,
      meta.tint,
      meta.avatar ?? null,
      isSelf ? 1 : 0,
    );

  store.upsertItem({
    id: itemId,
    accountId,
    source: "mail",
    kind: "mail",
    threadId,
    containerId: `mb-${String(env.labelMailboxIds[0] ?? 1)}`,
    externalId: String(env.rowId),
    globalKey: env.rfcMessageId,
    senderSubjectId: env.senderEmail.toLowerCase(),
    senderName: env.senderName,
    senderEmail: env.senderEmail,
    senderInitials: meta.initials,
    senderTint: meta.tint,
    senderAvatarUrl: meta.avatar,
    createdAt: env.dateReceivedMs,
    subject: env.subject,
    snippet: env.summary,
    bodyText,
    flagsMask: (env.read ? 0 : 1) | (env.flagged ? 2 : 0) | (isSelf ? 8 : 0),
    bodyState: env.emlxPath !== undefined ? 0 : 1,
    bodyRef: env.emlxPath,
    containerIds: env.labelMailboxIds.map((mbId) => `mb-${String(mbId)}`),
  });
  ingestMailAttachments(store, env, parsedEmlx, isFixture);
}

function resolveMailTriageState(
  store: StoreDb,
  inboxId: string,
  newest: MailEnvelopeRecord,
  nowMs: number,
): { readonly state: string; readonly unread: number; readonly flagged: number } {
  const triage = sqlGet<{
    readonly state: string;
    readonly unread_override: number | null;
    readonly flagged_override: number | null;
    readonly updated_at: number;
  }>(
    store.db,
    `SELECT state, unread_override, flagged_override, updated_at
     FROM local_triage_intent WHERE inbox_id = ?`,
    inboxId,
  );
  const providerUnread = newest.read ? 0 : 1;
  const providerFlagged = newest.flagged ? 1 : 0;
  if (triage === undefined) {
    return { state: "open", unread: providerUnread, flagged: providerFlagged };
  }
  const reopened =
    (triage.state === "settled" || triage.state === "archived") &&
    newest.dateReceivedMs > triage.updated_at;
  if (reopened) {
    store.db
      .prepare(`UPDATE local_triage_intent SET state = 'open', updated_at = ? WHERE inbox_id = ?`)
      .run(nowMs, inboxId);
    return {
      state: "open",
      unread: providerUnread,
      flagged: triage.flagged_override ?? providerFlagged,
    };
  }
  return {
    state: triage.state,
    unread: triage.unread_override ?? providerUnread,
    flagged: triage.flagged_override ?? providerFlagged,
  };
}

function upsertMailInboxRow(
  store: StoreDb,
  newest: MailEnvelopeRecord,
  nowMs: number,
  isFixture: boolean,
): void {
  const { threadId, inboxId } = makeThreadAndInboxIds(newest, isFixture);
  const meta = personMeta(newest.senderEmail, newest.senderName, isFixture);
  const triage = resolveMailTriageState(store, inboxId, newest, nowMs);
  store.db
    .prepare(
      `INSERT OR REPLACE INTO handles(handle, kind, account_id, source, target_id, updated_at)
       VALUES (?, 'mail', ?, 'mail', ?, ?)`,
    )
    .run(`airdust:mail/${inboxId}`, newest.accountId, inboxId, nowMs);
  store.db
    .prepare(
      `INSERT OR REPLACE INTO inbox_items(
         id, account_id, account_label, source, kind, target_id, thread_id, sender, title,
         snippet, time_label, group_label, arrived_at, initials, tint, avatar_url, state,
         unread, flagged
       ) VALUES (?, ?, ?, 'mail', 'mail', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      inboxId,
      newest.accountId,
      newest.accountAddress,
      `mail-row-${String(newest.rowId)}`,
      threadId,
      newest.senderName,
      newest.subject,
      newest.summary,
      formatShortTime(newest.dateReceivedMs),
      formatDayGroup(newest.dateReceivedMs, nowMs),
      newest.dateReceivedMs,
      meta.initials,
      meta.tint,
      meta.avatar ?? null,
      triage.state,
      triage.unread,
      triage.flagged,
    );
}

function reconcileRemovedMailRows(
  store: StoreDb,
  snapshotRowIds: ReadonlySet<string>,
  activeInboxIds: ReadonlySet<string>,
): void {
  const existingItems = sqlAll<{ readonly id: string; readonly external_id: string }>(
    store.db,
    `SELECT id, external_id FROM items WHERE source = 'mail' AND kind = 'mail'`,
  );
  for (const row of existingItems) {
    if (!snapshotRowIds.has(row.external_id)) {
      store.deleteItem(row.id);
    }
  }
  const existingInbox = sqlAll<{ readonly id: string; readonly account_id: string }>(
    store.db,
    `SELECT id, account_id FROM inbox_items WHERE source = 'mail' AND kind = 'mail'`,
  );
  for (const row of existingInbox) {
    if (!activeInboxIds.has(row.id)) {
      store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(row.id);
      store.db.prepare(`DELETE FROM handles WHERE handle = ?`).run(`airdust:mail/${row.id}`);
      store.deleteEntityTrigrams(row.account_id, "attachment", row.id);
    }
  }
}

/** Syncs Apple Mail envelopes + lazy `.emlx` refs read-only into `store.sqlite`. */
export function syncMailFromDisk(
  store: StoreDb,
  options: {
    readonly mailRoot?: string | undefined;
    readonly nowMs: number;
    readonly isFixture?: boolean | undefined;
  },
): number {
  const isFixture = options.isFixture === true;
  const foundIndex = findEnvelopeIndex(options.mailRoot);
  if (foundIndex === undefined) {
    return 0;
  }
  const nextSnapshot = captureSparseMailSnapshot(foundIndex.indexPath);
  const prevSnapshot = lastMailSnapshots.get(store);
  if (prevSnapshot !== undefined) {
    const diff = diffSparseMailSnapshots(prevSnapshot, nextSnapshot);
    if (
      diff.addedRowIds.length === 0 &&
      diff.updatedRowIds.length === 0 &&
      diff.deletedRowIds.length === 0 &&
      diff.labelChanges === 0
    ) {
      return 0;
    }
  }
  const envelopes = readMailEnvelopes({ mailRoot: options.mailRoot, limit: 200 });
  const snapshotRowIds = new Set<string>();
  for (let i = 0; i < nextSnapshot.rowIds.length; i += 1) {
    const isDeleted = ((nextSnapshot.states[i] ?? 0) & 4) !== 0;
    if (!isDeleted) {
      snapshotRowIds.add(String(nextSnapshot.rowIds[i] ?? 0));
    }
  }
  store.transaction(() => {
    const activeInboxIds = new Set<string>();
    const byConv = new Map<string, Array<MailEnvelopeRecord>>();
    for (const env of envelopes) {
      ingestSingleMailEnvelope(store, env, isFixture);
      const { inboxId } = makeThreadAndInboxIds(env, isFixture);
      activeInboxIds.add(inboxId);
      const list = byConv.get(inboxId) ?? [];
      list.push(env);
      byConv.set(inboxId, list);
    }
    for (const list of byConv.values()) {
      const newest = [...list].sort((a, b) => b.dateReceivedMs - a.dateReceivedMs)[0];
      if (newest !== undefined) {
        upsertMailInboxRow(store, newest, options.nowMs, isFixture);
      }
    }
    reconcileRemovedMailRows(store, snapshotRowIds, activeInboxIds);
  });
  lastMailSnapshots.set(store, nextSnapshot);
  store.bumpRevision();
  return envelopes.length;
}
