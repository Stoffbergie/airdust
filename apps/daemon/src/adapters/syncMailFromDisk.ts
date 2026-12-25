// @effect-diagnostics nodeBuiltinImport:off
import * as NodeTimersPromises from "node:timers/promises";

import { formatDayLabel } from "@airdust/shared/inboxTime";

import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { settleFinishedMailMoves } from "../store/MailWritebackQueue.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { MailEnvelopeRecord } from "./mail/envelopeReader.ts";
import { readMailCursor, writeMailCursor } from "./mail/mailCursors.ts";
import { renameFolderReplies } from "./mail/mailFolderEnvelope.ts";
import { type MailIndexContents, readMailIndex } from "./mail/mailIndexContents.ts";
import {
  forgetMovedConversations,
  inGeneration,
  readAwaitedMessages,
  readMovedConversations,
  rememberMovedConversations,
  resolveIndexGeneration,
  restoreMovedConversation,
} from "./mail/mailIndexGeneration.ts";
import {
  ingestMailMessage,
  mailItemId,
  type OpenedMailFile,
  openMailFile,
} from "./mail/mailIngest.ts";
import type { ResolvedAppleMailAccount } from "./mail/mailMetadata.ts";
import { findEnvelopeIndex, readIndexFileStamp } from "./mail/mailPaths.ts";
import { removeStraySearchEntries } from "./mail/mailSearchRepair.ts";
import {
  ensureMailAccount,
  inboxIdOfThread,
  makeThreadAndInboxIds,
  readMailAccounts,
} from "./mail/mailSyncHelpers.ts";
import { type MailSyncPlan, planMailSync, readStoredMailRows } from "./mail/mailSyncPlan.ts";
import {
  removeInboxRow,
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

/** Lets the daemon answer requests in between by never holding on for much longer than this. */
const STEP_BUDGET_MS = 25;
/** Raised when messages have to be read again because reading them has changed. */
const READER_VERSION = "2";

/** Handles items in transactions of about one step each, and pauses after every one. */
function* inSteps<T>(
  store: StoreDb,
  items: Iterable<T>,
  handle: (item: T) => void,
): Generator<void, void> {
  const iterator = items[Symbol.iterator]();
  let next = iterator.next();
  while (next.done !== true) {
    store.transaction(() => {
      const stepEnd = performance.now() + STEP_BUDGET_MS;
      while (next.done !== true && performance.now() < stepEnd) {
        handle(next.value);
        next = iterator.next();
      }
    });
    yield;
  }
}

/** The address of an account in lower case, or nothing when it is only a guess. */
function readOwnAddress(account: ResolvedAppleMailAccount | undefined): string | null {
  return account === undefined || account.isEmailGuessed ? null : account.email.toLowerCase();
}

function applyAccounts(store: StoreDb, index: MailIndexContents, isFixture: boolean): void {
  const markOwnAddress = store.db.prepare(
    `UPDATE identity_endpoints SET is_self = (subject_id IS :address)
     WHERE account_id = :accountId AND source = 'mail' AND is_self <> (subject_id IS :address)`,
  );
  for (const account of index.accounts.values()) {
    markOwnAddress.run({ address: readOwnAddress(account), accountId: account.accountId });
    ensureMailAccount(store, {
      accountId: account.accountId,
      accountAddress: account.email,
      isAddressGuessed: account.isEmailGuessed,
      aliases: account.aliases,
      displayName: account.displayName,
      isPersonalHint: account.isPersonal,
      isFixture,
    });
  }
}

/**
 * Takes a message's number away from the conversation that had it before. That conversation leaves
 * the inbox at the same moment, instead of staying there without its messages, unless it is one of
 * the current ones.
 */
function releaseRowId(store: StoreDb, rowId: number, currentIds: ReadonlySet<string>): void {
  const previous = sqlGet<{ readonly thread_id: string }>(
    store.db,
    `SELECT thread_id FROM items WHERE id = ?`,
    mailItemId(rowId),
  );
  if (previous === undefined) return;
  const inboxId = inboxIdOfThread(previous.thread_id);
  if (!currentIds.has(inboxId)) removeInboxRow(store, inboxId);
}

/**
 * Brings one conversation after the other up to date. Messages new to the store go in one by one.
 * What takes a message away from another conversation happens together with the inbox row.
 */
function* applyConversations(
  store: StoreDb,
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
  options: MailSyncOptions & {
    readonly plan: MailSyncPlan;
    readonly indexWrittenAt: number;
    readonly ingest: (env: MailEnvelopeRecord) => void;
  },
): Generator<void, number> {
  const { nowMs, isFixture = false, plan, ingest } = options;
  const startMode = querySourceConfigs(store.db).mail.startMode;
  const cutoffMs = resolveStartCutoffMs(store, nowMs);
  const conversations = groupByConversation(envelopes, isFixture);
  const currentIds = new Set(
    [...conversations]
      .filter(([, messages]) => messages.some((message) => message.inInbox))
      .map(([inboxId]) => inboxId),
  );
  const moved = readMovedConversations(store);
  const added = new Set(plan.added);
  const changed = new Set(plan.changed);
  let changedRows = 0;
  const finish = (inboxId: string, allMessages: ReadonlyArray<MailEnvelopeRecord>): void => {
    for (const env of allMessages) {
      if (!changed.has(env)) continue;
      releaseRowId(store, env.rowId, currentIds);
      ingest(env);
    }
    restoreMovedConversation(store, moved, inboxId, allMessages);
    const messages = allMessages.filter((message) => message.inInbox);
    const thread = { messages, nowMs, startMode, cutoffMs, isFixture };
    if (syncMailInboxRow(store, thread)) changedRows += 1;
  };
  function* listWork(): Generator<() => void> {
    for (const [inboxId, messages] of conversations) {
      for (const env of messages) if (added.has(env)) yield () => ingest(env);
      yield () => finish(inboxId, messages);
    }
  }
  yield* inSteps(store, listWork(), (work) => work());
  store.transaction(() => {
    changedRows += removeStaleInboxRows(store, currentIds);
    if (settleFinishedMailMoves(store, options.indexWrittenAt)) changedRows += 1;
  });
  return changedRows;
}

/** Carries out a plan. What left the inbox goes last, once no conversation shows it any more. */
function* applyPlan(
  store: StoreDb,
  plan: MailSyncPlan,
  index: MailIndexContents,
  options: MailSyncOptions & { readonly envelopes: ReadonlyArray<MailEnvelopeRecord> },
): Generator<void, number> {
  const ingest = (env: MailEnvelopeRecord, file: OpenedMailFile | undefined): void =>
    ingestMailMessage(store, {
      env,
      file,
      ownAddress: readOwnAddress(index.accounts.get(env.accountId)),
      isFixture: options.isFixture ?? false,
    });
  const reflag = store.db.prepare(`UPDATE items SET flags_mask = ? WHERE id = ?`);
  yield* inSteps(store, plan.reflag, (row) => reflag.run(row.flagsMask, row.id));
  let rereadCount = 0;
  yield* inSteps(store, plan.reread, ({ env, bodyRef }) => {
    const emlxPath = index.locateBody(env);
    const file = emlxPath === bodyRef ? undefined : openMailFile(store, env.rowId, emlxPath);
    if (file === undefined) return;
    ingest(env, file);
    rereadCount += 1;
  });
  const changedRows = yield* applyConversations(store, options.envelopes, {
    ...options,
    plan,
    indexWrittenAt: index.writtenAt,
    ingest: (env) => ingest(env, openMailFile(store, env.rowId, index.locateBody(env))),
  });
  yield* inSteps(store, plan.removedIds, (id) => store.deleteItem(id));
  const changedItems = [plan.reflag, plan.added, plan.changed, plan.removedIds];
  return changedItems.reduce((count, items) => count + items.length, changedRows + rereadCount);
}

/** Whether mail is read again without a change: for missing files, and for the names of the days. */
function isDueAnyway(last: LastMailSync, nowMs: number): boolean {
  if (formatDayLabel(last.atMs, nowMs) !== "Today") return true;
  return last.hasMissingBodies && nowMs - last.atMs >= MISSING_BODY_RETRY_MS;
}

/**
 * Brings the store up to date with Apple Mail's inbox, read-only, and returns how much it changed.
 * Each step leaves the store consistent; when the steps are not run to the end, the next sync finds
 * what is still missing. A rebuilt index is gone through twice, to pick up what the user did to
 * conversations while they moved.
 */
function* mailSyncSteps(store: StoreDb, options: MailSyncOptions): Generator<void, number> {
  const { nowMs, isFixture = false } = options;
  const found = findEnvelopeIndex(options.mailRoot);
  if (found === undefined) return 0;
  const fileStamp = readIndexFileStamp(found.indexPath);
  const last = lastMailSyncs.get(store);
  const isUpToDate = last?.fileStamp === fileStamp && !isDueAnyway(last, nowMs);
  if (options.force !== true && isUpToDate) return 0;

  const storedRows = readStoredMailRows(store);
  const generation = resolveIndexGeneration(store, found, isFixture);
  const awaited = generation.isRebuilt ? storedRows : readAwaitedMessages(store);
  const index = readMailIndex({ ...found, mailRoot: options.mailRoot }, storedRows, awaited);
  yield;
  const envelopes = index.envelopes.map((env) => inGeneration(env, generation.number));
  const isOutdated = readMailCursor(store, "reader_version") !== READER_VERSION;
  const plan = planMailSync(storedRows, envelopes, {
    isFixture,
    isOutdated,
    isBodyComplete: index.isBodyComplete,
  });
  const accountsBefore = readMailAccounts(store);
  store.transaction(() => {
    if (isOutdated) removeStraySearchEntries(store);
    if (!isFixture) {
      if (!generation.isKnown && !generation.isRebuilt)
        renameFolderReplies(store, found.indexPath, generation);
      rememberMovedConversations(store, storedRows, envelopes, generation);
    }
    applyAccounts(store, index, isFixture);
  });
  yield;
  const changed = yield* applyPlan(store, plan, index, { ...options, envelopes });
  store.transaction(() => {
    if (!isFixture) pruneRemovedMailAccounts(store, new Set(index.accounts.keys()));
    if (!generation.isRebuilt) forgetMovedConversations(store, envelopes);
    writeMailCursor(store, "reader_version", READER_VERSION);
  });
  lastMailSyncs.set(store, {
    fileStamp: generation.isRebuilt ? "" : fileStamp,
    atMs: nowMs,
    newestRowId: index.newestRowId,
    folders: index.folders,
    hasMissingBodies: hasMissingBodies(store, index),
  });
  const isChangedElsewhere =
    last?.newestRowId !== index.newestRowId || last.folders !== index.folders;
  const isShownAnew = isChangedElsewhere || readMailAccounts(store) !== accountsBefore;
  if (changed > 0 || isShownAnew) store.bumpRevision();
  return changed;
}

/** Runs a whole mail sync at once and returns how much it changed. */
export function syncMailFromDisk(store: StoreDb, options: MailSyncOptions): number {
  const steps = mailSyncSteps(store, options);
  let step = steps.next();
  while (step.done !== true) step = steps.next();
  return step.value;
}

/** Runs a mail sync step by step, letting waiting requests through in between. */
export async function syncMailInSteps(
  store: StoreDb,
  options: MailSyncOptions & { readonly shouldStop: () => boolean },
): Promise<void> {
  for (const _ of mailSyncSteps(store, options)) {
    await NodeTimersPromises.setImmediate();
    if (options.shouldStop()) return;
  }
}
