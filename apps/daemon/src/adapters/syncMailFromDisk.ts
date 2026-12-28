import { formatDayLabel } from "@airdust/shared/inboxTime";

import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { TableReads } from "../store/TableChanges.ts";
import type { MailEnvelopeRecord } from "./mail/envelopeReader.ts";
import { applyConversations } from "./mail/mailConversationSync.ts";
import { readMailCursor, writeMailCursor } from "./mail/mailCursors.ts";
import { renameFolderReplies } from "./mail/mailFolderEnvelope.ts";
import {
  hasMissingBodies,
  type MailIndexContents,
  readMailIndex,
} from "./mail/mailIndexContents.ts";
import {
  findGoneRows,
  forgetMovedConversations,
  inGeneration,
  readAwaitedMessages,
  rememberMovedConversations,
  resolveIndexGeneration,
} from "./mail/mailIndexGeneration.ts";
import { ingestMailMessage, type OpenedMailFile, openMailFile } from "./mail/mailIngest.ts";
import { findEnvelopeIndex, readIndexFileStamp } from "./mail/mailPaths.ts";
import { removeStraySearchEntries } from "./mail/mailSearchRepair.ts";
import { readMailAccounts, readOwnAddress, storeMailAccounts } from "./mail/mailSyncHelpers.ts";
import {
  type MailSyncPlan,
  planMailSync,
  readStoredMailRows,
  type StoredMailRow,
} from "./mail/mailSyncPlan.ts";
import { readInParts } from "./mail/readInParts.ts";
import { inSteps, runSteps } from "./storeSteps.ts";

const MISSING_BODY_RETRY_MS = 60_000;
/** Raised when messages have to be read again because reading them has changed. */
const READER_VERSION = "2";

interface MailSyncOptions {
  readonly mailRoot?: string | undefined;
  readonly nowMs: number;
  readonly isFixture?: boolean | undefined;
  readonly force?: boolean | undefined;
}

interface LastMailSync {
  readonly fileStamp: string;
  readonly atMs: number;
  readonly newestRowId: number;
  readonly folders: string;
  readonly hasMissingBodies: boolean;
}

const lastMailSyncs = new WeakMap<StoreDb, LastMailSync>();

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

/** Carries out a plan. What left the inbox goes last, once no conversation shows it any more. */
function* applyPlan(
  store: StoreDb,
  plan: MailSyncPlan,
  index: MailIndexContents,
  options: MailSyncOptions & {
    readonly envelopes: ReadonlyArray<MailEnvelopeRecord>;
    readonly storedRows: ReadonlyArray<StoredMailRow>;
  },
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

/** Whether messages or folders changed since the last sync, also outside the inbox. */
function isChangedElsewhere(last: LastMailSync | undefined, index: MailIndexContents): boolean {
  return last?.newestRowId !== index.newestRowId || last.folders !== index.folders;
}

/** Tells how often the user's decisions, such as flags and archived mail, have changed by now. */
function readDecisionChanges(store: StoreDb): TableReads {
  const readOne = () => sqlGet(store.db, `SELECT 1 FROM local_triage_intent LIMIT 1`);
  return store.tableChanges.record(readOne).reads;
}

/**
 * Brings the store up to date with Apple Mail's inbox, read-only, and returns how much it changed.
 * Each step leaves the store consistent; when the steps are not run to the end, the next sync finds
 * what is still missing. A rebuilt index is gone through twice, and so is one during which
 * decisions about conversations changed, to pick up what the user did to them meanwhile.
 */
function* mailSyncSteps(store: StoreDb, options: MailSyncOptions): Generator<void, number> {
  const { nowMs, isFixture = false } = options;
  const found = findEnvelopeIndex(options.mailRoot);
  if (found === undefined) return 0;
  const fileStamp = readIndexFileStamp(found.indexPath);
  const last = lastMailSyncs.get(store);
  const isUpToDate = last?.fileStamp === fileStamp && !isDueAnyway(last, nowMs);
  if (options.force !== true && isUpToDate) return 0;

  const decisionsBefore = readDecisionChanges(store);
  const storedRows = yield* readStoredMailRows(store);
  const generation = resolveIndexGeneration(store, found, isFixture);
  const awaited = generation.isRebuilt ? storedRows : readAwaitedMessages(store);
  const source = { ...found, mailRoot: options.mailRoot };
  const index = yield* readMailIndex(source, storedRows, awaited);
  yield;
  const envelopes = yield* readInParts(index.envelopes, (part) =>
    part.map((env) => inGeneration(env, generation.number)),
  );
  const isOutdated = readMailCursor(store, "reader_version") !== READER_VERSION;
  const plan = yield* planMailSync(storedRows, envelopes, {
    isFixture,
    isOutdated,
    isBodyComplete: index.isBodyComplete,
  });
  const goneRows = yield* findGoneRows(storedRows, envelopes);
  const accountsBefore = readMailAccounts(store);
  store.transaction(() => {
    if (isOutdated) removeStraySearchEntries(store);
    if (!isFixture) {
      if (!generation.isKnown && !generation.isRebuilt)
        renameFolderReplies(store, found.indexPath, generation);
      rememberMovedConversations(store, goneRows, envelopes, generation);
    }
    storeMailAccounts(store, index.accounts, isFixture);
  });
  yield;
  const changed = yield* applyPlan(store, plan, index, { ...options, envelopes, storedRows });
  store.transaction(() => {
    if (!isFixture) pruneRemovedMailAccounts(store, new Set(index.accounts.keys()));
    if (!generation.isRebuilt) forgetMovedConversations(store, envelopes);
    writeMailCursor(store, "reader_version", READER_VERSION);
  });
  const hasNewRows = changed + plan.reread.length > 0;
  const rowsNow = hasNewRows ? yield* readStoredMailRows(store) : storedRows;
  yield;
  const isSecondLookDue = generation.isRebuilt || !store.tableChanges.isUnchanged(decisionsBefore);
  lastMailSyncs.set(store, {
    fileStamp: isSecondLookDue ? "" : fileStamp,
    atMs: nowMs,
    newestRowId: index.newestRowId,
    folders: index.folders,
    hasMissingBodies: hasMissingBodies(rowsNow, index),
  });
  const isShownAnew = isChangedElsewhere(last, index) || readMailAccounts(store) !== accountsBefore;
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
  await runSteps(mailSyncSteps(store, options), options.shouldStop);
}
