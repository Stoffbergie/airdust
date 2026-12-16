import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { sqlGet } from "../store/queryRows.ts";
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
import { htmlToParagraphs } from "./mail/htmlText.ts";
import { ensureMailAccount, makeThreadAndInboxIds, personMeta } from "./mail/mailSyncHelpers.ts";
import {
  reconcileRemovedMailRows,
  resolveStartCutoffMs,
  upsertMailInboxRow,
} from "./mail/mailTriageSync.ts";

const lastMailSnapshots = new WeakMap<StoreDb, SparseMailSnapshot>();

function resolveIndexedMailBody(
  parsedEmlx: ReturnType<typeof readEmlxFile>,
  summary: string,
): string {
  if (parsedEmlx === undefined) return summary;
  if (parsedEmlx.textBody.length > 0) return parsedEmlx.textBody;
  if (parsedEmlx.htmlBody.length > 0) {
    return htmlToParagraphs(parsedEmlx.htmlBody).join("\n\n") || summary;
  }
  return summary;
}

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
  const bodyText = resolveIndexedMailBody(parsedEmlx, env.summary);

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

function hasPendingBodyDownloads(store: StoreDb): boolean {
  const hit = sqlGet<{ readonly c: number }>(
    store.db,
    `SELECT count(*) AS c FROM items WHERE source = 'mail' AND kind = 'mail' AND body_state = 1`,
  );
  return (hit?.c ?? 0) > 0;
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
  if (prevSnapshot !== undefined && !hasPendingBodyDownloads(store)) {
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
  const envelopes = readMailEnvelopes({ mailRoot: options.mailRoot, limit: 5000 });
  const startMode = querySourceConfigs(store.db).mail.startMode;
  const cutoffMs = resolveStartCutoffMs(store, options.nowMs);
  const snapshotRowIds = new Set<string>();
  for (let i = 0; i < nextSnapshot.rowIds.length; i += 1) {
    const isDeleted = ((nextSnapshot.states[i] ?? 0) & 4) !== 0;
    if (!isDeleted) {
      snapshotRowIds.add(String(nextSnapshot.rowIds[i] ?? 0));
    }
  }
  store.transaction(() => {
    const byConv = new Map<string, Array<MailEnvelopeRecord>>();
    for (const env of envelopes) {
      ingestSingleMailEnvelope(store, env, isFixture);
      const { inboxId } = makeThreadAndInboxIds(env, isFixture);
      const list = byConv.get(inboxId) ?? [];
      list.push(env);
      byConv.set(inboxId, list);
    }
    for (const list of byConv.values()) {
      const newest = [...list].sort((a, b) => b.dateReceivedMs - a.dateReceivedMs)[0];
      if (newest !== undefined) {
        upsertMailInboxRow(store, { newest, nowMs: options.nowMs, startMode, cutoffMs, isFixture });
      }
    }
    reconcileRemovedMailRows(store, snapshotRowIds);
  });
  lastMailSnapshots.set(store, nextSnapshot);
  store.bumpRevision();
  return envelopes.length;
}
