// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { sqlAll } from "../store/queryRows.ts";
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
import { retryMissingMailBodies } from "./mail/mailBodyRetry.ts";
import {
  discoverAppleMailAccounts,
  readActiveMailMembership,
  type ResolvedAppleMailAccount,
} from "./mail/mailMetadata.ts";
import { ensureMailAccount, makeThreadAndInboxIds, personMeta } from "./mail/mailSyncHelpers.ts";
import {
  reconcileRemovedMailRows,
  removeItemOfOtherAccount,
  resolveStartCutoffMs,
  upsertMailInboxRow,
} from "./mail/mailTriageSync.ts";

const lastMailSnapshots = new WeakMap<StoreDb, SparseMailSnapshot>();
const lastMailFileStamps = new WeakMap<StoreDb, string>();

function readIndexFileStamp(indexPath: string): string {
  const part = (p: string): string => {
    try {
      const st = NodeFS.statSync(p);
      return `${String(st.mtimeMs)}:${String(st.size)}`;
    } catch {
      return "none";
    }
  };
  return `${part(indexPath)}|${part(`${indexPath}-wal`)}`;
}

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

function upsertMailSenderEndpoint(
  store: StoreDb,
  args: {
    readonly accountId: string;
    readonly env: MailEnvelopeRecord;
    readonly meta: { readonly avatar?: string; readonly initials: string; readonly tint: string };
    readonly isSelf: boolean;
  },
): void {
  const { accountId, env, meta, isSelf } = args;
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
}

function ingestSingleMailEnvelope(
  store: StoreDb,
  env: MailEnvelopeRecord,
  isFixture: boolean,
  ctx: {
    readonly resolvedAccount?: ResolvedAppleMailAccount | undefined;
    readonly syncedAccountIds: Set<string>;
  },
): void {
  const resolvedAddress = ctx.resolvedAccount?.email ?? env.accountAddress;
  const accountId = ctx.syncedAccountIds.has(env.accountId)
    ? env.accountId
    : ensureMailAccount(store, {
        accountId: env.accountId,
        accountAddress: resolvedAddress,
        displayName: ctx.resolvedAccount?.displayName,
        isPersonalHint: ctx.resolvedAccount?.isPersonal,
        isFixture,
      });
  ctx.syncedAccountIds.add(accountId);
  const meta = personMeta(env.senderEmail, env.senderName, isFixture);
  const { threadId } = makeThreadAndInboxIds(env, isFixture);
  const itemId = `mail-row-${String(env.rowId)}`;
  const isSelf = env.senderEmail.toLowerCase() === resolvedAddress.toLowerCase();
  const parsedEmlx = env.emlxPath !== undefined ? readEmlxFile(env.emlxPath) : undefined;
  upsertMailSenderEndpoint(store, { accountId, env, meta, isSelf });
  removeItemOfOtherAccount(store, itemId, accountId);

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
    bodyText: resolveIndexedMailBody(parsedEmlx, env.summary),
    flagsMask: (env.read ? 0 : 1) | (env.flagged ? 2 : 0) | (isSelf ? 8 : 0),
    bodyState: env.emlxPath !== undefined ? 0 : 1,
    bodyRef: env.emlxPath,
    containerIds: env.labelMailboxIds.map((mbId) => `mb-${String(mbId)}`),
  });
  ingestMailAttachments(store, env, parsedEmlx, isFixture);
}

function isSnapshotUnchanged(store: StoreDb, nextSnapshot: SparseMailSnapshot): boolean {
  const prevSnapshot = lastMailSnapshots.get(store);
  if (prevSnapshot === undefined) return false;
  const diff = diffSparseMailSnapshots(prevSnapshot, nextSnapshot);
  return (
    diff.addedRowIds.length === 0 &&
    diff.updatedRowIds.length === 0 &&
    diff.deletedRowIds.length === 0 &&
    diff.labelChanges === 0
  );
}

function pruneRemovedMailAccounts(store: StoreDb, activeIds: ReadonlySet<string>): void {
  if (activeIds.size === 0) return;
  const existing = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM accounts WHERE source = 'mail'`,
  );
  for (const acc of existing) {
    if (activeIds.has(acc.id)) continue;
    for (const row of sqlAll<{ readonly id: string }>(
      store.db,
      `SELECT id FROM items WHERE account_id = ?`,
      acc.id,
    )) {
      store.deleteItem(row.id);
    }
    store.db.prepare(`DELETE FROM inbox_items WHERE account_id = ?`).run(acc.id);
    store.db.prepare(`DELETE FROM handles WHERE account_id = ?`).run(acc.id);
    store.db.prepare(`DELETE FROM identity_endpoints WHERE account_id = ?`).run(acc.id);
    store.db.prepare(`DELETE FROM threads WHERE account_id = ?`).run(acc.id);
    store.db.prepare(`DELETE FROM containers WHERE account_id = ?`).run(acc.id);
    store.db.prepare(`DELETE FROM accounts WHERE id = ?`).run(acc.id);
  }
}

function applySyncedMailBatch(
  store: StoreDb,
  params: {
    readonly discoveredAccounts: ReadonlyMap<string, ResolvedAppleMailAccount>;
    readonly envelopes: ReadonlyArray<MailEnvelopeRecord>;
    readonly membership: ReturnType<typeof readActiveMailMembership>;
    readonly nowMs: number;
    readonly startMode: "zero" | "unread" | "all";
    readonly cutoffMs: number;
    readonly isFixture: boolean;
  },
): void {
  const { discoveredAccounts, envelopes, membership, nowMs, startMode, cutoffMs, isFixture } =
    params;
  store.transaction(() => {
    const syncedAccountIds = new Set<string>();
    for (const acc of discoveredAccounts.values()) {
      syncedAccountIds.add(
        ensureMailAccount(store, {
          accountId: acc.accountId,
          accountAddress: acc.email,
          displayName: acc.displayName,
          isPersonalHint: acc.isPersonal,
          isFixture,
        }),
      );
    }
    const byConv = new Map<string, Array<MailEnvelopeRecord>>();
    for (const env of envelopes) {
      const resolvedAcc = discoveredAccounts.get(env.accountId);
      const hydratedEnv =
        resolvedAcc !== undefined ? { ...env, accountAddress: resolvedAcc.email } : env;
      ingestSingleMailEnvelope(store, hydratedEnv, isFixture, {
        resolvedAccount: resolvedAcc,
        syncedAccountIds,
      });
      const { inboxId } = makeThreadAndInboxIds(hydratedEnv, isFixture);
      const list = byConv.get(inboxId) ?? [];
      list.push(hydratedEnv);
      byConv.set(inboxId, list);
    }
    for (const list of byConv.values()) {
      const newest = [...list].sort((a, b) => b.dateReceivedMs - a.dateReceivedMs)[0];
      if (newest !== undefined) {
        upsertMailInboxRow(store, { newest, nowMs, startMode, cutoffMs, isFixture });
      }
    }
    reconcileRemovedMailRows(store, membership);
    if (!isFixture) pruneRemovedMailAccounts(store, syncedAccountIds);
  });
}

/** Syncs Apple Mail envelopes + lazy `.emlx` refs read-only into `store.sqlite`. */
export function syncMailFromDisk(
  store: StoreDb,
  options: {
    readonly mailRoot?: string | undefined;
    readonly nowMs: number;
    readonly isFixture?: boolean | undefined;
    readonly force?: boolean | undefined;
  },
): number {
  const isFixture = options.isFixture === true;
  const foundIndex = findEnvelopeIndex(options.mailRoot);
  if (foundIndex === undefined) return 0;
  const fileStamp = readIndexFileStamp(foundIndex.indexPath);
  if (!isFixture && options.force !== true && lastMailFileStamps.get(store) === fileStamp) {
    return retryMissingMailBodies(store, options.nowMs, options.mailRoot);
  }
  const nextSnapshot = captureSparseMailSnapshot(foundIndex.indexPath);
  if (options.force !== true && isSnapshotUnchanged(store, nextSnapshot)) {
    lastMailFileStamps.set(store, fileStamp);
    return isFixture ? 0 : retryMissingMailBodies(store, options.nowMs, options.mailRoot);
  }
  const discoveredAccounts = discoverAppleMailAccounts(foundIndex.indexPath);
  const envelopes = readMailEnvelopes({ mailRoot: options.mailRoot, limit: 5000 });
  const startMode = querySourceConfigs(store.db).mail.startMode;
  const cutoffMs = resolveStartCutoffMs(store, options.nowMs);
  const membership = readActiveMailMembership(foundIndex.indexPath);
  applySyncedMailBatch(store, {
    discoveredAccounts,
    envelopes,
    membership,
    nowMs: options.nowMs,
    startMode,
    cutoffMs,
    isFixture,
  });
  lastMailSnapshots.set(store, nextSnapshot);
  lastMailFileStamps.set(store, fileStamp);
  store.bumpRevision();
  return envelopes.length;
}
