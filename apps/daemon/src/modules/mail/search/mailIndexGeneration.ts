// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { MailEnvelopeRecord } from "../../mailReading.ts";
import { readHighestRowId } from "../reading/mailEnvelopeLookup.ts";
import { readInParts } from "../reading/readInParts.ts";
import { isNumberedMessageId, type StoredMailIdentity } from "../store/mailIdentity.ts";
import {
  findEnvelopeIndex,
  readEnvelopesByRowId,
  withEnvelopeIndex,
} from "../sync/envelopeReader.ts";
import { readMailCursor, writeMailCursor } from "../sync/mailCursors.ts";
import {
  inboxIdOfThread,
  makeThreadAndInboxIds,
  migrateConversationThreadRefs,
} from "../sync/mailSyncHelpers.ts";
import type { StoredMailRow } from "../sync/mailSyncPlan.ts";

/** Tells two index files apart, so a rebuilt index is noticed even at the same path. */
function readIndexIdentity(found: {
  readonly versionRoot: string;
  readonly indexPath: string;
}): string {
  const { ino } = NodeFS.statSync(found.indexPath);
  return `${NodePath.basename(found.versionRoot)}:${String(ino)}`;
}

/** Whether the last sync read the index Apple Mail uses now, so stored numbers still count. */
export function isIndexOfLastSync(
  store: Pick<StoreDb, "db">,
  found: { readonly versionRoot: string; readonly indexPath: string },
): boolean {
  return readMailCursor(store, "index_identity") === readIndexIdentity(found);
}

/** Which numbering of Apple Mail's index the stored conversation ids belong to. */
export interface IndexGeneration {
  readonly identity: string;
  readonly number: number;
  readonly isRebuilt: boolean;
  /** Whether the store says which index it was made from. One written by 0.2.2 does not. */
  readonly isKnown: boolean;
  /** Whether the store had no mail to compare with the index, so it may be rebuilt after all. */
  readonly isUncertain: boolean;
}

/**
 * Whether Apple Mail numbers its messages differently than at the last sync, for a store that does
 * not say which index that sync read. Only looks at what that sync itself showed: other rows may be
 * left from an earlier rebuild, after which the user went on with the numbering there is now. An
 * index that has not given out all of those numbers yet is a new one Mail is still filling. Nothing
 * is returned when that sync showed no mail to compare.
 */
function isNumberedAnew(store: Pick<StoreDb, "db">, indexPath: string): boolean | undefined {
  const shown = sqlAll<{
    readonly rowId: number;
    readonly account_id: string;
    readonly arrived_at: number;
  }>(
    store.db,
    `SELECT CAST(m.external_id AS INTEGER) AS rowId, i.account_id, i.arrived_at
     FROM inbox_items i
     JOIN items m ON m.id = i.target_id
     JOIN handles h ON h.handle = 'airdust:mail/' || i.id
     WHERE i.source = 'mail' AND i.kind = 'mail'
       AND h.updated_at = (SELECT max(updated_at) FROM handles WHERE kind = 'mail')`,
  );
  if (shown.length === 0) return undefined;
  const rowIds = shown.map((row) => row.rowId);
  const { current, highestRowId } = withEnvelopeIndex(indexPath, (db) => ({
    current: readEnvelopesByRowId(db, rowIds),
    highestRowId: readHighestRowId(db),
  }));
  if (highestRowId !== undefined && highestRowId < Math.max(...rowIds)) return true;
  const shownByRowId = new Map(shown.map((row) => [row.rowId, row]));
  const isUnmoved = (env: MailEnvelopeRecord): boolean => {
    const row = shownByRowId.get(env.rowId);
    return row?.account_id === env.accountId && row.arrived_at === env.dateReceivedMs;
  };
  return current.length === 0 || !current.every(isUnmoved);
}

/**
 * Numbers the index Apple Mail currently uses. Row and conversation ids start over when Mail
 * rebuilds its index, so conversations of a later generation get ids of their own and nothing the
 * user did to one conversation can end up on another.
 */
export function resolveIndexGeneration(
  store: Pick<StoreDb, "db">,
  found: { readonly versionRoot: string; readonly indexPath: string },
  isFixture: boolean,
): IndexGeneration {
  const number = readIndexGeneration(store);
  const identity = readIndexIdentity(found);
  const knownIdentity = readMailCursor(store, "index_identity");
  const isChanged =
    knownIdentity === undefined
      ? !isFixture && isNumberedAnew(store, found.indexPath)
      : knownIdentity !== identity;
  const isRebuilt = isChanged === true;
  return {
    identity,
    number: isRebuilt ? number + 1 : number,
    isRebuilt,
    isKnown: knownIdentity !== undefined,
    isUncertain: isChanged === undefined,
  };
}

/**
 * Returns the inbox id the store has for a message's conversation, or nothing until the next sync
 * when Apple Mail has rebuilt its index and the same number means another conversation.
 */
export function readInboxIdNaming(
  store: Pick<StoreDb, "db">,
): (env: MailEnvelopeRecord) => string | undefined {
  const found = findEnvelopeIndex();
  if (found === undefined || !isIndexOfLastSync(store, found)) return () => undefined;
  const generation = readIndexGeneration(store);
  return (env) => makeThreadAndInboxIds(inGeneration(env, generation), false).inboxId;
}

/** Which generation the conversation numbers of the last sync belong to. */
function readIndexGeneration(store: Pick<StoreDb, "db">): number {
  return Number(readMailCursor(store, "index_generation") ?? "0");
}

/**
 * Which generation the numbers in Apple Mail's index belong to now. After a rebuild that is the one
 * the next sync is about to write.
 */
export function readCurrentGeneration(store: Pick<StoreDb, "db">): number {
  const found = findEnvelopeIndex();
  return found === undefined
    ? readIndexGeneration(store)
    : resolveIndexGeneration(store, found, false).number;
}

/** Whether a conversation id was given out before Apple Mail last rebuilt its index. */
export function isOfEarlierIndex(store: Pick<StoreDb, "db">, threadId: string): boolean {
  const numbers = /^mail:.*:conv-(?:(\d+)\.)?\d+$/.exec(threadId);
  return numbers !== null && Number(numbers[1] ?? "0") < readIndexGeneration(store);
}

/** Marks a message's conversation as belonging to a generation after the first. */
export function inGeneration(env: MailEnvelopeRecord, generation: number): MailEnvelopeRecord {
  if (generation === 0) return env;
  return { ...env, conversationId: `${String(generation)}.${env.conversationId}` };
}

/**
 * Names a message across conversations by its Message-ID, sender and time, as `isSameMessage` does.
 * One without a Message-ID only has the number Apple Mail gave it, which starts over on a rebuild,
 * so it is never taken for a message of another generation.
 */
function messageKey(
  env: Pick<MailEnvelopeRecord, "rfcMessageId" | "senderEmail" | "dateReceivedMs">,
  inboxId: string,
): string {
  const key = [env.rfcMessageId, env.senderEmail.toLowerCase(), env.dateReceivedMs];
  if (!isNumberedMessageId(env.rfcMessageId)) return JSON.stringify(key);
  const generation = /:(\d+)\.\d+$/.exec(inboxId)?.[1] ?? "0";
  return JSON.stringify([...key, generation]);
}

/** Finds in steps the stored messages whose conversation Apple Mail no longer lists. */
export function* findGoneRows(
  storedRows: ReadonlyArray<StoredMailRow>,
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
): Generator<void, Array<StoredMailRow>> {
  const currentIds = new Set(
    yield* readInParts(envelopes, (part) =>
      part.map((env) => makeThreadAndInboxIds(env, false).inboxId),
    ),
  );
  return yield* readInParts(storedRows, (part) =>
    part.filter((row) => !currentIds.has(inboxIdOfThread(row.thread_id))),
  );
}

/**
 * Remembers by message which conversation the user's decisions belong to before its id goes away,
 * and that it is in the inbox: mail read elsewhere only stays there because it was there already.
 */
export function rememberMovedConversations(
  store: StoreDb,
  goneRows: ReadonlyArray<StoredMailRow>,
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
  generation: IndexGeneration,
): void {
  writeMailCursor(store, "index_identity", generation.identity);
  writeMailCursor(store, "index_generation", String(generation.number));
  if (goneRows.length === 0) return;
  const currentKeys = new Set(
    envelopes.map((env) => {
      const { inboxId } = makeThreadAndInboxIds(env, false);
      return `${env.accountId} ${messageKey(env, inboxId)}`;
    }),
  );
  const remember = store.db.prepare(
    `INSERT OR IGNORE INTO mail_moved_conversations(account_id, message_key, inbox_id)
     VALUES (?, ?, ?)`,
  );
  const keepOpen = store.db.prepare(
    `INSERT OR IGNORE INTO local_triage_intent(inbox_id, state, updated_at, seen_arrived_at)
     SELECT id, state, arrived_at, arrived_at FROM inbox_items WHERE id = ? AND state = 'open'`,
  );
  for (const row of goneRows) {
    const inboxId = inboxIdOfThread(row.thread_id);
    const key = messageKey(
      {
        rfcMessageId: row.global_key,
        senderEmail: row.sender_email,
        dateReceivedMs: row.created_at,
      },
      inboxId,
    );
    const canReturn = generation.isRebuilt && !isNumberedMessageId(row.global_key);
    if (canReturn || currentKeys.has(`${row.account_id} ${key}`)) {
      remember.run(row.account_id, key, inboxId);
      keepOpen.run(inboxId);
    }
  }
}

/** Lists the messages of earlier conversations that Apple Mail has yet to read into its new index. */
export function readAwaitedMessages(store: StoreDb): Array<StoredMailIdentity> {
  return sqlAll<StoredMailIdentity>(
    store.db,
    `SELECT DISTINCT '' AS external_id, account_id, message_key ->> 0 AS global_key,
            message_key ->> 1 AS sender_email, message_key ->> 2 AS created_at
     FROM mail_moved_conversations`,
  );
}

/** Every earlier conversation id still waiting for its messages, by account and message. */
export function readMovedConversations(store: StoreDb): Map<string, Array<string>> {
  const rows = sqlAll<{
    readonly account_id: string;
    readonly message_key: string;
    readonly inbox_id: string;
  }>(store.db, `SELECT account_id, message_key, inbox_id FROM mail_moved_conversations`);
  const moved = new Map<string, Array<string>>();
  for (const row of rows) {
    const key = `${row.account_id} ${row.message_key}`;
    const previousIds = moved.get(key) ?? [];
    previousIds.push(row.inbox_id);
    moved.set(key, previousIds);
  }
  return moved;
}

/** The earlier ids of a conversation, found by its messages. */
export function listPreviousIds(
  moved: ReadonlyMap<string, ReadonlyArray<string>>,
  inboxId: string,
  messages: ReadonlyArray<MailEnvelopeRecord>,
): ReadonlySet<string> {
  if (moved.size === 0) return new Set();
  return new Set(
    messages.flatMap((env) => moved.get(`${env.accountId} ${messageKey(env, inboxId)}`) ?? []),
  );
}

/**
 * Hands a conversation the latest triage and everything queued for it under its earlier ids. A flag
 * set on either of them stays.
 */
export function restoreMovedConversation(
  store: StoreDb,
  moved: ReadonlyMap<string, ReadonlyArray<string>>,
  inboxId: string,
  messages: ReadonlyArray<MailEnvelopeRecord>,
): void {
  const previousIds = listPreviousIds(moved, inboxId, messages);
  for (const previousId of previousIds) {
    store.db
      .prepare(
        `UPDATE local_triage_intent SET flagged_override = coalesce(flagged_override,
           (SELECT max(flagged_override) FROM local_triage_intent WHERE inbox_id IN (:now, :before))),
           is_flag_kept = (SELECT max(is_flag_kept) FROM local_triage_intent WHERE inbox_id IN (:now, :before))
         WHERE inbox_id IN (:now, :before)`,
      )
      .run({ now: inboxId, before: previousId });
    store.db
      .prepare(
        `DELETE FROM local_triage_intent WHERE inbox_id = ? AND updated_at <
           (SELECT updated_at FROM local_triage_intent WHERE inbox_id = ?)`,
      )
      .run(inboxId, previousId);
    store.db
      .prepare(`UPDATE OR IGNORE local_triage_intent SET inbox_id = ? WHERE inbox_id = ?`)
      .run(inboxId, previousId);
    store.db
      .prepare(`UPDATE OR IGNORE mail_writeback SET inbox_id = ? WHERE inbox_id = ?`)
      .run(inboxId, previousId);
    store.db
      .prepare(
        `UPDATE outbox SET payload_json = json_set(payload_json, '$.inboxId', ?)
         WHERE json_extract(payload_json, '$.inboxId') = ?`,
      )
      .run(inboxId, previousId);
    migrateConversationThreadRefs(store, previousId, inboxId);
  }
}

/** Stops waiting for the messages that are back. */
export function forgetMovedConversations(
  store: StoreDb,
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
): void {
  if (readAwaitedMessages(store).length === 0) return;
  const forget = store.db.prepare(
    `DELETE FROM mail_moved_conversations WHERE account_id = ? AND message_key = ?`,
  );
  for (const env of envelopes) {
    const { inboxId } = makeThreadAndInboxIds(env, false);
    forget.run(env.accountId, messageKey(env, inboxId));
  }
}
