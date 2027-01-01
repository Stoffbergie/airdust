import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { TableReads } from "../../../store/TableChanges.ts";
import { inSteps, runSteps } from "../../../sync/storeSteps.ts";
import type { SyncPass } from "../../appModule.ts";
import {
  MAIL_COUNT_ID,
  noteFirstReadCount,
  readFirstReadCount,
} from "../../firstRun/store/firstReadCounts.ts";
import type { MailEnvelopeRecord } from "../../mailReading.ts";
import { renameFolderReplies } from "../folders/mailFolderEnvelope.ts";
import { readInParts } from "../reading/readInParts.ts";
import { type MailIndexContents, readMailIndex } from "../search/mailIndexContents.ts";
import {
  findGoneRows,
  forgetMovedConversations,
  type IndexGeneration,
  inGeneration,
  readAwaitedMessages,
  rememberMovedConversations,
  resolveIndexGeneration,
} from "../search/mailIndexGeneration.ts";
import { removeStraySearchEntries } from "../search/mailSearchRepair.ts";
import { applyConversations } from "./mailConversationSync.ts";
import { readMailCursor, writeMailCursor } from "./mailCursors.ts";
import { ingestMailMessage, type OpenedMailFile, openMailFile } from "./mailIngest.ts";
import {
  findKnownMail,
  type LastMailSync,
  lookForMailNews,
  type MailNow,
  rememberMail,
} from "./mailNews.ts";
import { findEnvelopeIndex, readIndexFileStamp } from "./mailPaths.ts";
import { readMailAccounts, readOwnAddress, storeMailAccounts } from "./mailSyncHelpers.ts";
import {
  type MailSyncPlan,
  planMailSync,
  readStoredMailRows,
  type StoredMailRow,
} from "./mailSyncPlan.ts";

/** Raised when messages have to be read again because reading them has changed. */
const READER_VERSION = "2";
const SHOW_EVERY_MS = 500;

interface MailSyncOptions {
  readonly mailRoot?: string | undefined;
  readonly nowMs: number;
  readonly isFixture?: boolean | undefined;
  readonly force?: boolean | undefined;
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
  const total = plan.added.length + plan.changed.length + plan.reread.length;
  let done = 0;
  const ingest = (env: MailEnvelopeRecord, file: OpenedMailFile | undefined): void => {
    done += 1;
    noteFirstReadCount(MAIL_COUNT_ID, { done, total, share: done / total });
    ingestMailMessage(store, {
      env,
      file,
      ownAddress: readOwnAddress(index.accounts.get(env.accountId)),
      isFixture: options.isFixture ?? false,
    });
  };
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

/** Whether messages or folders changed since the last sync, also outside the inbox. */
function isChangedElsewhere(
  last: LastMailSync | undefined,
  now: Pick<LastMailSync, "newestRowId" | "folders">,
): boolean {
  return last?.newestRowId !== now.newestRowId || last.folders !== now.folders;
}

/** Whether mail can stay as the last sync left it. */
function* hasNoMailNews(store: StoreDb, now: Omit<MailNow, "store">): Generator<void, boolean> {
  const last = lastMailSyncs.get(store);
  const known = last && (yield* lookForMailNews(last, { ...now, store }));
  if (known === undefined) return false;
  lastMailSyncs.set(store, known);
  if (isChangedElsewhere(last, known)) store.bumpRevision();
  return true;
}

/**
 * Whether it can be enough to read what is new: when the numbers of the last sync still count, and
 * no message is looked for by what it is.
 */
function canReadNews(
  generation: IndexGeneration,
  awaited: ReadonlyArray<unknown>,
  isOutdated: boolean,
): boolean {
  return !isOutdated && generation.isKnown && !generation.isRebuilt && awaited.length === 0;
}

/** Drops what Apple Mail has no more, and notes that all messages are read the way they are now. */
function finishSync(
  store: StoreDb,
  sync: {
    readonly index: MailIndexContents;
    readonly envelopes: ReadonlyArray<MailEnvelopeRecord>;
    readonly generation: IndexGeneration;
    readonly isFixture: boolean;
  },
): void {
  const { index, envelopes, generation, isFixture } = sync;
  if (!isFixture) pruneRemovedMailAccounts(store, new Set(index.accounts.keys()));
  if (!generation.isRebuilt) forgetMovedConversations(store, envelopes);
  writeMailCursor(store, "reader_version", READER_VERSION);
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
  const source = { ...found, mailRoot: options.mailRoot };
  const fileStamp = readIndexFileStamp(found.indexPath);
  const last = lastMailSyncs.get(store);
  const now = { ...source, fileStamp, nowMs };
  if (options.force !== true && (yield* hasNoMailNews(store, now))) return 0;

  const decisionsBefore = readDecisionChanges(store);
  const storedRows = yield* readStoredMailRows(store);
  const generation = resolveIndexGeneration(store, found, isFixture);
  const isOutdated = readMailCursor(store, "reader_version") !== READER_VERSION;
  const awaited = generation.isRebuilt ? storedRows : readAwaitedMessages(store);
  const known = canReadNews(generation, awaited, isOutdated)
    ? findKnownMail(last, storedRows, options)
    : undefined;
  const index = yield* readMailIndex(source, { storedRows, awaited, known });
  yield;
  const envelopes = yield* readInParts(index.envelopes, (part) =>
    part.map((env) => inGeneration(env, generation.number)),
  );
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
    finishSync(store, { index, envelopes, generation, isFixture });
  });
  const hasNewRows = changed + plan.reread.length > 0;
  const rowsNow = hasNewRows ? yield* readStoredMailRows(store) : storedRows;
  yield;
  const isSecondLookDue = generation.isRebuilt || !store.tableChanges.isUnchanged(decisionsBefore);
  lastMailSyncs.set(
    store,
    rememberMail(index, rowsNow, {
      fileStamp: isSecondLookDue ? "" : fileStamp,
      atMs: nowMs,
      decisions: decisionsBefore,
      last,
    }),
  );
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

/** Has the mail read so far shown twice a second at most, and only when more of it was read. */
function showMailSoFar(store: StoreDb, onSoFar: () => void): () => void {
  let shownAtMs = performance.now();
  let shown = readFirstReadCount(MAIL_COUNT_ID);
  return () => {
    const nowMs = performance.now();
    const count = readFirstReadCount(MAIL_COUNT_ID);
    if (count === shown || nowMs - shownAtMs < SHOW_EVERY_MS) return;
    shownAtMs = nowMs;
    shown = count;
    store.bumpRevision();
    onSoFar();
  };
}

/**
 * Brings the store up to date step by step, letting waiting requests through in between. Says
 * whether Apple Mail was there to read.
 */
export async function syncChangedMail(store: StoreDb, pass: SyncPass): Promise<boolean> {
  const steps = mailSyncSteps(store, { nowMs: pass.nowMs, force: pass.reingestMail });
  await runSteps(steps, pass.shouldStop, showMailSoFar(store, pass.onSoFar));
  const wasRead = findEnvelopeIndex() !== undefined;
  if (wasRead) pass.onMailRead();
  return wasRead;
}
