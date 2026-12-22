import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { settleFinishedMailMoves } from "../store/MailWritebackQueue.ts";
import { sqlAll } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { findEnvelopeIndex, type MailEnvelopeRecord } from "./mail/envelopeReader.ts";
import { renameFolderReplies } from "./mail/mailFolderEnvelope.ts";
import {
  type MailIndexContents,
  readIndexFileStamp,
  readMailIndex,
} from "./mail/mailIndexContents.ts";
import {
  inGeneration,
  readAwaitedMessages,
  readMovedConversations,
  rememberMovedConversations,
  resolveIndexGeneration,
  restoreMovedConversation,
} from "./mail/mailIndexGeneration.ts";
import { ingestMailMessage } from "./mail/mailIngest.ts";
import { ensureMailAccount, makeThreadAndInboxIds } from "./mail/mailSyncHelpers.ts";
import { type MailSyncPlan, planMailSync, readStoredMailRows } from "./mail/mailSyncPlan.ts";
import {
  removeStaleInboxRows,
  resolveStartCutoffMs,
  syncMailInboxRow,
} from "./mail/mailTriageSync.ts";

const MISSING_BODY_RETRY_MS = 60_000;

interface LastMailSync {
  readonly fileStamp: string;
  readonly atMs: number;
  readonly newestRowId: number;
  readonly folders: string;
  readonly hasMissingBodies: boolean;
}

const lastMailSyncs = new WeakMap<StoreDb, LastMailSync>();

function readMailAccounts(store: StoreDb): string {
  return JSON.stringify(
    sqlAll(store.db, `SELECT id, label, address FROM accounts WHERE source = 'mail' ORDER BY id`),
  );
}

/** Whether a message was stored without its whole text, or from a file Apple Mail has moved since. */
function hasMissingBodies(store: StoreDb, index: MailIndexContents): boolean {
  const stored = readStoredMailRows(store);
  const bodyRefs = new Map(stored.map((row) => [row.external_id, row.body_ref]));
  return index.envelopes.some(
    (env) => !index.isBodyComplete(env, bodyRefs.get(String(env.rowId)) ?? null),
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
    for (const table of ["inbox_items", "handles", "identity_endpoints", "threads", "containers"]) {
      store.db.prepare(`DELETE FROM ${table} WHERE account_id = ?`).run(acc.id);
    }
    store.db.prepare(`DELETE FROM accounts WHERE id = ?`).run(acc.id);
  }
}

function groupByConversation(
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
  isFixture: boolean,
): Map<string, Array<MailEnvelopeRecord>> {
  const conversations = new Map<string, Array<MailEnvelopeRecord>>();
  for (const env of envelopes) {
    const { inboxId } = makeThreadAndInboxIds(env, isFixture);
    const messages = conversations.get(inboxId) ?? [];
    messages.push(env);
    conversations.set(inboxId, messages);
  }
  return conversations;
}

interface MailSyncOptions {
  readonly mailRoot?: string | undefined;
  readonly nowMs: number;
  readonly isFixture?: boolean | undefined;
  readonly force?: boolean | undefined;
}

function applyMessages(
  store: StoreDb,
  plan: MailSyncPlan,
  index: MailIndexContents,
  isFixture: boolean,
): void {
  const markOwnAddress = store.db.prepare(
    `UPDATE identity_endpoints SET is_self = (subject_id = :address)
     WHERE account_id = :accountId AND source = 'mail' AND is_self <> (subject_id = :address)`,
  );
  for (const account of index.accounts.values()) {
    markOwnAddress.run({ address: account.email.toLowerCase(), accountId: account.accountId });
    ensureMailAccount(store, {
      accountId: account.accountId,
      accountAddress: account.email,
      displayName: account.displayName,
      isPersonalHint: account.isPersonal,
      isFixture,
    });
  }
  for (const id of plan.removedIds) store.deleteItem(id);
  for (const row of plan.reflag) {
    store.db.prepare(`UPDATE items SET flags_mask = ? WHERE id = ?`).run(row.flagsMask, row.id);
  }
  for (const env of plan.ingest) {
    ingestMailMessage(store, {
      env,
      emlxPath: index.locateBody(env),
      ownAddress: index.accounts.get(env.accountId)?.email ?? "",
      isFixture,
    });
  }
}

function applyConversations(
  store: StoreDb,
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
  options: MailSyncOptions,
): number {
  const { nowMs, isFixture = false } = options;
  const startMode = querySourceConfigs(store.db).mail.startMode;
  const cutoffMs = resolveStartCutoffMs(store, nowMs);
  const conversations = groupByConversation(envelopes, isFixture);
  const moved = readMovedConversations(store);
  const currentIds = new Set<string>();
  let changed = 0;
  for (const [inboxId, allMessages] of conversations) {
    restoreMovedConversation(store, moved, inboxId, allMessages);
    const messages = allMessages.filter((message) => message.inInbox);
    if (messages.length === 0) continue;
    currentIds.add(inboxId);
    if (syncMailInboxRow(store, { messages, nowMs, startMode, cutoffMs, isFixture })) changed += 1;
  }
  changed += removeStaleInboxRows(store, currentIds);
  if (settleFinishedMailMoves(store, nowMs)) changed += 1;
  return changed;
}

/** Brings the store up to date with Apple Mail's inbox, read-only, and counts what it changed. */
export function syncMailFromDisk(store: StoreDb, options: MailSyncOptions): number {
  const { nowMs, isFixture = false } = options;
  const found = findEnvelopeIndex(options.mailRoot);
  if (found === undefined) return 0;
  const fileStamp = readIndexFileStamp(found.indexPath);
  const last = lastMailSyncs.get(store);
  const isRetryDue = last?.hasMissingBodies === true && nowMs - last.atMs >= MISSING_BODY_RETRY_MS;
  if (options.force !== true && last?.fileStamp === fileStamp && !isRetryDue) return 0;

  const storedRows = readStoredMailRows(store);
  const generation = resolveIndexGeneration(store, found, isFixture);
  const awaited = generation.isRebuilt ? storedRows : readAwaitedMessages(store);
  const index = readMailIndex({ ...found, mailRoot: options.mailRoot }, storedRows, awaited);
  const envelopes = index.envelopes.map((env) => inGeneration(env, generation.number));
  const plan = planMailSync(storedRows, envelopes, {
    isFixture,
    ownAddressOf: (accountId) => index.accounts.get(accountId)?.email ?? "",
    locateBody: index.locateBody,
    isBodyComplete: index.isBodyComplete,
  });
  const accountsBefore = readMailAccounts(store);
  const changedRows = store.transaction(() => {
    if (!isFixture) {
      if (!generation.isKnown && !generation.isRebuilt)
        renameFolderReplies(store, found.indexPath, generation);
      rememberMovedConversations(store, storedRows, envelopes, generation);
    }
    applyMessages(store, plan, index, isFixture);
    const changed = applyConversations(store, envelopes, options);
    if (!isFixture) pruneRemovedMailAccounts(store, new Set(index.accounts.keys()));
    return changed;
  });
  lastMailSyncs.set(store, {
    fileStamp,
    atMs: nowMs,
    newestRowId: index.newestRowId,
    folders: index.folders,
    hasMissingBodies: hasMissingBodies(store, index),
  });
  const changed = changedRows + plan.removedIds.length + plan.reflag.length + plan.ingest.length;
  const isChangedElsewhere =
    last?.newestRowId !== index.newestRowId || last.folders !== index.folders;
  const isShownAnew = isChangedElsewhere || readMailAccounts(store) !== accountsBefore;
  if (changed > 0 || isShownAnew) store.bumpRevision();
  return changed;
}
