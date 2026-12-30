import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, SearchHitView } from "@airdust/contracts";
import { rowIdOfShownMessage } from "@airdust/shared/mailMessageId";

import {
  BACKGROUND_LOCK_WAIT_MS,
  type MailEnvelopeRecord,
  readNewestRowId,
  withEnvelopeIndex,
} from "../adapters/mail/envelopeReader.ts";
import {
  isSameMessage,
  shownFolderMessageId,
  type StoredMailIdentity,
} from "../adapters/mail/mailIdentity.ts";
import {
  inGeneration,
  readCurrentGeneration,
  readInboxIdNaming,
} from "../adapters/mail/mailIndexGeneration.ts";
import { findEnvelopeIndex } from "../adapters/mail/mailPaths.ts";
import { searchAppleMail } from "../adapters/mail/mailSearchReader.ts";
import { makeThreadAndInboxIds, personMeta } from "../adapters/mail/mailSyncHelpers.ts";
import { indexNewMailTexts, type ReadableMail } from "../adapters/mail/mailTextIndex.ts";
import { dropMailWordIndex, withMailWordIndex } from "../adapters/mail/mailWordIndex.ts";
import { queryOwnMailAddresses } from "./ownMail.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import { buildRangeCondition, limitToFiles } from "./searchConditions.ts";
import type { SearchContext } from "./SearchEngine.ts";
import { limitFound } from "./SearchItemQuery.ts";
import { formatSearchRecencyTime, scoreSearchHit } from "./searchScoring.ts";
import type { StoreDb } from "./StoreDb.ts";

const MAX_SHOWN_LENGTH = 500;
const MAX_MATCHES = 40;

function toMailHit(
  ctx: SearchContext,
  env: MailEnvelopeRecord,
  { rankIndex, threadId }: { readonly rankIndex: number; readonly threadId: string },
): SearchHitView {
  const id = shownFolderMessageId(env);
  const sender = env.senderName.slice(0, MAX_SHOWN_LENGTH);
  const snippet = env.summary.slice(0, MAX_SHOWN_LENGTH);
  const title = env.subject.slice(0, MAX_SHOWN_LENGTH) || snippet.slice(0, 60);
  const { initials, tint } = personMeta(env.senderEmail, sender, false);
  return {
    id,
    kind: "mail",
    source: "mail",
    accountId: env.accountId,
    title,
    subtitle: `${sender} · mail`,
    snippet,
    time: formatSearchRecencyTime(env.dateReceivedMs, ctx.nowMs),
    atMs: ctx.isConnectionSearch ? env.dateReceivedMs : undefined,
    mailThreadId: ctx.isConnectionSearch ? threadId : undefined,
    initials,
    tint: tint as AvatarTint,
    senderEmail: env.senderEmail || undefined,
    targetSection: "inbox",
    targetId: id,
    score: scoreSearchHit({
      rankIndex,
      createdAt: env.dateReceivedMs,
      nowMs: ctx.nowMs,
      foldedTerms: ctx.foldedTerms,
      title,
      sender,
    }),
  };
}

/** Whether a conversation is found once, by its newest mail, as for a connection's date alone. */
function isOneOfEach({ isConnectionSearch, terms, narrowing }: SearchContext): boolean {
  const isAboutPeople = (narrowing?.mine ?? narrowing?.people) !== undefined;
  const hasWriter = isAboutPeople || (narrowing?.sender ?? []).length > 0;
  return isConnectionSearch && terms.length === 0 && !hasWriter;
}

/** Finds out which messages belong to a conversation deleted in Airdust. */
export function readDeletedCheck(store: Pick<StoreDb, "db">): (env: MailEnvelopeRecord) => boolean {
  const deleted = new Set<string | undefined>(
    sqlAll<{ readonly inbox_id: string }>(
      store.db,
      `SELECT inbox_id FROM local_triage_intent WHERE state = 'deleted'`,
    ).map((row) => row.inbox_id),
  );
  const inboxIdOf = readInboxIdNaming(store);
  return (env) => deleted.has(inboxIdOf(env));
}

/** Finds out which messages Airdust has stored, and so found already. */
function readStoredCheck(db: DatabaseSync): (env: MailEnvelopeRecord) => boolean {
  const receivedThen = db.prepare(
    `SELECT external_id, account_id, global_key, sender_email, created_at FROM items
     WHERE account_id = ? AND created_at = ? AND source = 'mail'`,
  );
  return (env) => {
    const stored: unknown = receivedThen.all(env.accountId, env.dateReceivedMs);
    return (stored as ReadonlyArray<StoredMailIdentity>).some((mail) => isSameMessage(mail, env));
  };
}

function readThreadNaming(db: DatabaseSync): (env: MailEnvelopeRecord) => string {
  const generation = readCurrentGeneration({ db });
  return (env) => makeThreadAndInboxIds(inGeneration(env, generation), false).threadId;
}

/**
 * Finds out which messages Airdust has stored a newer one of the conversation of that was asked
 * for.
 */
function readNewerStoredCheck({
  db,
  narrowing,
}: SearchContext): (env: MailEnvelopeRecord) => boolean {
  const withFile = limitToFiles(narrowing ?? {});
  const newerInConversation = db.prepare(
    `SELECT 1 FROM items i WHERE i.thread_id = ? AND i.account_id = ? AND i.created_at >= ?
       AND ${buildRangeCondition("i.created_at", narrowing?.ranges)} ${withFile.sql} LIMIT 1`,
  );
  const threadIdOf = readThreadNaming(db);
  return (env) =>
    newerInConversation.get(
      threadIdOf(env),
      env.accountId,
      env.dateReceivedMs,
      ...withFile.params,
    ) !== undefined;
}

function isMailEnabled(db: DatabaseSync): boolean {
  const account = sqlGet(db, `SELECT 1 FROM accounts WHERE source = 'mail' AND enabled = 1`);
  return account !== undefined;
}

/** Finds Apple Mail with the accounts that are switched on, or nothing when none is. */
function findReadableMail(db: DatabaseSync): ReadableMail | undefined {
  const accountIds = sqlAll<{ readonly id: string }>(
    db,
    `SELECT id FROM accounts WHERE source = 'mail' AND enabled = 1 ORDER BY id`,
  ).map(({ id }) => id);
  const found = accountIds.length === 0 ? undefined : findEnvelopeIndex();
  return found && { ...found, accountIds };
}

/** Changes when mail or one of its accounts is switched on or off. Nothing while that is unknown. */
export function describeReadableMail(db: DatabaseSync): string | undefined {
  try {
    return JSON.stringify(findReadableMail(db) ?? "none");
  } catch {
    return undefined;
  }
}

/**
 * Indexes the words of the mail in Apple Mail ahead of the next search, and removes that index
 * while mail is switched off. While Mail's index cannot be read, everything stays as it is. Returns
 * whether that worked.
 */
export function prepareMailSearch(db: DatabaseSync): boolean {
  try {
    const found = findReadableMail(db);
    if (found === undefined) dropMailWordIndex();
    else withMailWordIndex(found.indexPath, () => undefined);
    return true;
  } catch {
    return false;
  }
}

/** Changes when a message or the start of its text is new in Apple Mail. Nothing if unknown. */
export function describeNewestMail(db: DatabaseSync): string | undefined {
  try {
    const found = findReadableMail(db);
    if (found === undefined) return undefined;
    const readNewest = (index: DatabaseSync) =>
      JSON.stringify([
        readNewestRowId(index),
        sqlGet(index, `SELECT max(ROWID) AS summary FROM summaries`),
      ]);
    return withEnvelopeIndex(found.indexPath, readNewest, BACKGROUND_LOCK_WAIT_MS);
  } catch {
    return undefined;
  }
}

let isIndexingTexts = false;

/**
 * Indexes the text inside new mail of the accounts that are on, and the first time inside all of
 * it. What fails, such as when Mail's index cannot be read, is done the next time. Returns whether
 * it worked.
 */
export async function indexMailTexts(db: DatabaseSync): Promise<boolean> {
  if (isIndexingTexts) return false;
  isIndexingTexts = true;
  try {
    await indexNewMailTexts(() => findReadableMail(db));
    return true;
  } catch {
    return false;
  } finally {
    isIndexingTexts = false;
  }
}

/**
 * Finds archived, sent, filed and older mail in Apple Mail itself. While Mail's index cannot be
 * read, the mail Airdust stored is still found.
 */
export function findUnstoredMail(
  ctx: SearchContext,
  accountIds: ReadonlyArray<string>,
  isSuperseded: () => boolean,
): Array<MailEnvelopeRecord> {
  if (!isMailEnabled(ctx.db)) return [];
  try {
    const isStored = ctx.narrowing?.people === undefined ? readStoredCheck(ctx.db) : () => false;
    const isDeleted = readDeletedCheck(ctx);
    const isOnePerConversation = isOneOfEach(ctx);
    const hasNewerStored = isOnePerConversation ? readNewerStoredCheck(ctx) : () => false;
    return searchAppleMail({
      terms: ctx.terms,
      accountIds,
      ownAddresses: queryOwnMailAddresses(ctx.db),
      narrowing: ctx.narrowing,
      isLeftOut: (env) => isStored(env) || isDeleted(env) || hasNewerStored(env),
      isOnePerConversation,
      isSuperseded,
      startedAt: ctx.startedAt,
      limit: limitFound(ctx, MAX_MATCHES),
    });
  } catch {
    return [];
  }
}

/** Finds out which stored mail only Apple Mail has something newer of in the same conversation. */
function readNewerElsewhereCheck(
  ctx: SearchContext,
  newer: ReadonlyArray<MailEnvelopeRecord>,
): (hit: SearchHitView) => boolean {
  if (!isOneOfEach(ctx)) return () => false;
  const threadIds = new Set(newer.map(readThreadNaming(ctx.db)));
  const readThread = ctx.db.prepare(`SELECT thread_id AS threadId FROM items WHERE id = ?`);
  return ({ id, kind }) =>
    kind === "mail" &&
    threadIds.has(String(readThread.get(rowIdOfShownMessage(id))?.["threadId"] ?? ""));
}

/** Mail that only Apple Mail has, and which stored mail it takes the place of. */
export interface UnstoredMail {
  readonly hits: ReadonlyArray<SearchHitView>;
  readonly replaces: (stored: SearchHitView) => boolean;
}

/** Searches the mail that only Apple Mail has. */
export function searchUnstoredMail(
  ctx: SearchContext,
  accountIds: ReadonlyArray<string>,
  isSuperseded: () => boolean,
): UnstoredMail {
  const found = findUnstoredMail(ctx, accountIds, isSuperseded);
  try {
    const threadIdOf = readThreadNaming(ctx.db);
    return {
      hits: found.map((env, rankIndex) =>
        toMailHit(ctx, env, { rankIndex, threadId: threadIdOf(env) }),
      ),
      replaces: readNewerElsewhereCheck(ctx, found),
    };
  } catch {
    return { hits: [], replaces: () => false };
  }
}
