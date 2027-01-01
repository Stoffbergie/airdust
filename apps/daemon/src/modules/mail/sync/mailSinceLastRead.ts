import type { DatabaseSync } from "node:sqlite";

import { DAY_MS, sqlAll } from "../../../store/queryRows.ts";
import type { MailEnvelopeRecord } from "../../mailReading.ts";
import type { CatalogMailbox } from "../folders/mailboxCatalog.ts";
import { type MessageStates, readMessageStates } from "../reading/mailGlance.ts";
import { readInParts } from "../reading/readInParts.ts";
import type { StoredMailIdentity } from "../store/mailIdentity.ts";
import {
  isInMailboxes,
  readMailboxCatalog,
  readMailEnvelopes,
  readNewestRowId,
  readRestOfConversations,
  readShownEnvelopes,
} from "./envelopeReader.ts";

/** The messages of a read, and what tells later which of them changed. */
export interface KnownMail {
  readonly envelopes: ReadonlyArray<MailEnvelopeRecord>;
  readonly states: MessageStates;
  readonly newestRowId: number;
  /** The mailboxes, which are the same list for as long as none of them changes. */
  readonly mailboxes: ReadonlyArray<CatalogMailbox>;
  /** How many messages Apple Mail counted in the inboxes just before. */
  readonly inboxTotal: number;
}

/** What a read of Apple Mail's index starts from. */
export interface MailBefore {
  readonly storedRows: ReadonlyArray<StoredMailIdentity>;
  readonly awaited: ReadonlyArray<StoredMailIdentity>;
  /** The mail of the last read, when only what is new since has to be read. */
  readonly known: KnownMail | undefined;
}

function isInSamePlace(before: MailEnvelopeRecord, now: MailEnvelopeRecord): boolean {
  return (
    before.mailboxUrl === now.mailboxUrl &&
    before.conversationId === now.conversationId &&
    before.inInbox === now.inInbox &&
    before.inSent === now.inSent
  );
}

/** Reads the known messages that changed again, or returns nothing when one is not where it was. */
function* readChanged(
  db: DatabaseSync,
  known: KnownMail,
): Generator<void, ReadonlyArray<MailEnvelopeRecord> | undefined> {
  const states = yield* readMessageStates(db, [...known.states.keys()]);
  if (states.size !== known.states.size) return undefined;
  const changedIds = [...states.keys()].filter((id) => states.get(id) !== known.states.get(id));
  if (changedIds.length === 0) return [];
  const changed = yield* readInParts(changedIds, (part) => readShownEnvelopes(db, part));
  const before = new Map(known.envelopes.map((env) => [env.rowId, env]));
  const areInPlace = changed.every((env) => {
    const envBefore = before.get(env.rowId);
    return envBefore !== undefined && isInSamePlace(envBefore, env);
  });
  return areInPlace && changed.length === changedIds.length ? changed : undefined;
}

/** The newest first. Those of the same moment are in the order Apple Mail numbered them. */
function byNewest(a: MailEnvelopeRecord, b: MailEnvelopeRecord): number {
  return b.dateReceivedMs - a.dateReceivedMs || a.rowId - b.rowId;
}

/** Whether a message is so old that it may not be among the newest of its inbox. */
function hasOldMail(
  known: KnownMail,
  {
    added,
    addedIds,
  }: {
    readonly added: ReadonlyArray<MailEnvelopeRecord>;
    readonly addedIds: ReadonlySet<number>;
  },
): boolean {
  const oldBeforeMs = (known.envelopes[0]?.dateReceivedMs ?? 0) - DAY_MS;
  return added.some((env) => env.dateReceivedMs < oldBeforeMs && addedIds.has(env.rowId));
}

/**
 * Reads only what came in or changed since the last read. Returns nothing when that cannot be told
 * apart, such as when an older message was moved to an inbox, which its count then shows, or when
 * Apple Mail downloads old mail. All mail has to be read in that case.
 */
function* readMailSince(
  db: DatabaseSync,
  known: KnownMail,
  inboxTotal: number,
): Generator<void, KnownMail | undefined> {
  const newestRowId = readNewestRowId(db);
  if (newestRowId < known.newestRowId) return undefined;
  const mailboxes = readMailboxCatalog(db);
  if (mailboxes !== known.mailboxes) return undefined;
  const inboxes = mailboxes.filter(({ role }) => role === "inbox");
  const inInbox = isInMailboxes(db, inboxes);
  const addedIds = sqlAll<{ readonly rowId: number }>(
    db,
    `SELECT m.ROWID AS rowId FROM messages m
     WHERE m.ROWID > ? AND m.ROWID <= ? AND +m.deleted = 0 AND ${inInbox}`,
    known.newestRowId,
    newestRowId,
  ).map(({ rowId }) => rowId);
  if (inboxTotal - known.inboxTotal !== addedIds.length) return undefined;
  const changed = yield* readChanged(db, known);
  if (changed === undefined) return undefined;
  const restIds = addedIds.length === 0 ? [] : readRestOfConversations(db, addedIds, inInbox);
  const newIds = [...new Set([...addedIds, ...restIds])].filter((id) => !known.states.has(id));
  const added = yield* readInParts(newIds, (part) => readShownEnvelopes(db, part));
  if (hasOldMail(known, { added, addedIds: new Set(addedIds) })) return undefined;
  const read = [...changed, ...added];
  const readStates = yield* readMessageStates(
    db,
    read.map(({ rowId }) => rowId),
  );
  const envelopes = new Map(known.envelopes.map((env) => [env.rowId, env]));
  for (const env of read) envelopes.set(env.rowId, env);
  return {
    envelopes: [...envelopes.values()].sort(byNewest),
    states: new Map([...known.states, ...readStates]),
    newestRowId,
    mailboxes,
    inboxTotal,
  };
}

function* readAllMail(
  db: DatabaseSync,
  { storedRows, awaited }: MailBefore,
  inboxTotal: number,
): Generator<void, KnownMail> {
  const envelopes = yield* readMailEnvelopes(db, storedRows, awaited);
  const states = yield* readMessageStates(
    db,
    envelopes.map(({ rowId }) => rowId),
  );
  const newestRowId = readNewestRowId(db);
  return { envelopes, states, newestRowId, mailboxes: readMailboxCatalog(db), inboxTotal };
}

/** Reads what is new since the last time, or all mail when that is not enough. */
export function* readMail(
  db: DatabaseSync,
  before: MailBefore,
  inboxTotal: number,
): Generator<void, { readonly mail: KnownMail; readonly isWhole: boolean }> {
  const { known } = before;
  const since = known && (yield* readMailSince(db, known, inboxTotal));
  if (since !== undefined) return { mail: since, isWhole: false };
  return { mail: yield* readAllMail(db, before, inboxTotal), isWhole: true };
}
