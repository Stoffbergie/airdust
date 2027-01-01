import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { inSteps } from "../../../sync/storeSteps.ts";
import { querySourceConfigs } from "../../agents/store/drafts/AgentDraftQueries.ts";
import type { MailEnvelopeRecord } from "../../mailReading.ts";
import { settleFinishedMailMoves } from "../appleMail/MailWritebackQueue.ts";
import { listParts } from "../reading/readInParts.ts";
import {
  listPreviousIds,
  readMovedConversations,
  restoreMovedConversation,
} from "../search/mailIndexGeneration.ts";
import { mailItemId } from "./mailIngest.ts";
import { inboxIdOfThread, makeThreadAndInboxIds } from "./mailSyncHelpers.ts";
import type { MailSyncPlan, StoredMailRow } from "./mailSyncPlan.ts";
import {
  isInboxRowSettled,
  type MailTriagePass,
  readStoredConversations,
  removeInboxRow,
  removeStaleInboxRows,
  resolveStartCutoffMs,
  syncMailInboxRow,
} from "./mailTriageSync.ts";

type Conversation = readonly [inboxId: string, messages: ReadonlyArray<MailEnvelopeRecord>];

/** What a pass knows about all conversations before it looks at the first one. */
interface MailPass {
  readonly moved: ReadonlyMap<string, ReadonlyArray<string>>;
  /** The earlier ids in there, whose triage another conversation may take over in this pass. */
  readonly previousIds: ReadonlySet<string>;
  /** Messages that are new, changed or read again. */
  readonly touched: ReadonlySet<MailEnvelopeRecord>;
  readonly snippets: ReadonlyMap<string, string>;
  readonly triage: MailTriagePass;
}

function* groupByConversation(
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
  isFixture: boolean,
): Generator<void, Map<string, Array<MailEnvelopeRecord>>> {
  const conversations = new Map<string, Array<MailEnvelopeRecord>>();
  for (const part of listParts(envelopes)) {
    for (const env of part) {
      const { inboxId } = makeThreadAndInboxIds(env, isFixture);
      const messages = conversations.get(inboxId) ?? [];
      messages.push(env);
      conversations.set(inboxId, messages);
    }
    yield;
  }
  return conversations;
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

function listInboxMessages(messages: ReadonlyArray<MailEnvelopeRecord>) {
  return messages.filter((message) => message.inInbox);
}

/** Picks the conversations a pass has to work on. Nothing can change them while it compares. */
function findUnsettled(
  store: StoreDb,
  part: ReadonlyArray<Conversation>,
  pass: MailPass,
): ReadonlyArray<Conversation> {
  const inboxIds = part.map(([inboxId]) => inboxId);
  const stored = readStoredConversations(store, inboxIds, pass.snippets);
  return part.filter(([inboxId, messages]) => {
    const known = stored.get(inboxId);
    if (known === undefined || messages.some((env) => pass.touched.has(env))) return true;
    if (pass.previousIds.has(inboxId)) return true;
    if (listPreviousIds(pass.moved, inboxId, messages).size > 0) return true;
    return !isInboxRowSettled(known, { ...pass.triage, messages: listInboxMessages(messages) });
  });
}

/**
 * Brings one conversation after the other up to date. Messages new to the store go in one by one.
 * What takes a message away from another conversation happens together with the inbox row.
 */
export function* applyConversations(
  store: StoreDb,
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
  options: {
    readonly nowMs: number;
    readonly isFixture?: boolean | undefined;
    readonly plan: MailSyncPlan;
    readonly storedRows: ReadonlyArray<StoredMailRow>;
    readonly indexWrittenAt: number;
    readonly ingest: (env: MailEnvelopeRecord) => void;
  },
): Generator<void, number> {
  const { nowMs, isFixture = false, plan, ingest } = options;
  const startMode = querySourceConfigs(store.db).mail.startMode;
  const cutoffMs = resolveStartCutoffMs(store, nowMs);
  const conversations = yield* groupByConversation(envelopes, isFixture);
  const currentIds = new Set(
    [...conversations]
      .filter(([, messages]) => messages.some((message) => message.inInbox))
      .map(([inboxId]) => inboxId),
  );
  const moved = readMovedConversations(store);
  const added = new Set(plan.added);
  const changed = new Set(plan.changed);
  const pass: MailPass = {
    moved,
    previousIds: new Set([...moved.values()].flat()),
    touched: new Set([...added, ...changed, ...plan.reread.map(({ env }) => env)]),
    snippets: new Map(options.storedRows.map((row) => [row.id, row.snippet])),
    triage: { nowMs, startMode, cutoffMs, isFixture },
  };
  let changedRows = 0;
  const finish = (inboxId: string, allMessages: ReadonlyArray<MailEnvelopeRecord>): void => {
    for (const env of allMessages) {
      if (!changed.has(env)) continue;
      releaseRowId(store, env.rowId, currentIds);
      ingest(env);
    }
    restoreMovedConversation(store, moved, inboxId, allMessages);
    if (syncMailInboxRow(store, { ...pass.triage, messages: listInboxMessages(allMessages) }))
      changedRows += 1;
  };
  function* listWork(unsettled: ReadonlyArray<Conversation>): Generator<() => void> {
    for (const [inboxId, messages] of unsettled) {
      for (const env of messages) if (added.has(env)) yield () => ingest(env);
      yield () => finish(inboxId, messages);
    }
  }
  yield;
  for (const part of listParts([...conversations])) {
    const unsettled = findUnsettled(store, part, pass);
    yield;
    yield* inSteps(store, listWork(unsettled), (work) => work());
  }
  store.transaction(() => {
    changedRows += removeStaleInboxRows(store, currentIds);
    if (settleFinishedMailMoves(store, options.indexWrittenAt)) changedRows += 1;
  });
  return changedRows;
}
