import { formatDayLabel } from "@airdust/shared/inbox/inboxTime";

import type { StoreDb } from "../../../store/StoreDb.ts";
import type { TableReads } from "../../../store/TableChanges.ts";
import { hasFinishedMailMoves } from "../appleMail/MailWritebackQueue.ts";
import { areUnchanged, hasNewInboxMail } from "../reading/mailGlance.ts";
import {
  describeFolders,
  describeInboxes,
  listMissingBodies,
  type MailIndexContents,
  type MissingBody,
} from "../search/mailIndexContents.ts";
import { isIndexOfLastSync, readAwaitedMessages } from "../search/mailIndexGeneration.ts";
import { BACKGROUND_LOCK_WAIT_MS, readNewestRowId } from "./envelopeReader.ts";
import type { StoredMailRow } from "./mailSyncPlan.ts";
import { readEnvelopeIndexInSteps } from "./sharedEnvelopeIndex.ts";

const LOOK_FOR_BODIES_MS = 60_000;
/** Mail that just came in may get its text a moment later, so the newest are looked for sooner. */
const NEWEST_BODIES = 100;
/** How long a glance is enough. It does not see everything, such as a new name of an account. */
const GLANCE_COUNTS_MS = 60 * 60_000;

/** How often the messages themselves are compared, while nothing came in and no count changed. */
const COMPARE_EVERY_MS = 55_000;

/** What the last mail sync found, to tell whether there is news since. */
export interface LastMailSync extends Pick<
  MailIndexContents,
  | "newestRowId"
  | "mailboxes"
  | "folders"
  | "inboxes"
  | "envelopes"
  | "states"
  | "inboxTotal"
  | "locateBody"
> {
  /** Empty when mail has to be read once more. */
  readonly fileStamp: string;
  readonly atMs: number;
  /** When all mail was last read, and not only what was new. */
  readonly readWholeAtMs: number;
  /** Whether Apple Mail wrote since all mail was read. */
  readonly hasSkippedWrite: boolean;
  readonly lookedForBodiesAtMs: number;
  readonly comparedAtMs: number;
  /** How often the user's decisions had changed, as a sync also settles those with Mail. */
  readonly decisions: TableReads;
  /** The newest first. */
  readonly missingBodies: ReadonlyArray<MissingBody>;
}

/** Takes from a sync what the next one needs to tell whether there is news. */
export function rememberMail(
  index: MailIndexContents,
  storedRows: ReadonlyArray<StoredMailRow>,
  sync: Pick<LastMailSync, "fileStamp" | "atMs" | "decisions"> & {
    readonly last: LastMailSync | undefined;
  },
): LastMailSync {
  const { last, fileStamp, atMs, decisions } = sync;
  return {
    fileStamp,
    atMs,
    decisions,
    readWholeAtMs: index.isWhole || last === undefined ? atMs : last.readWholeAtMs,
    hasSkippedWrite: !index.isWhole,
    lookedForBodiesAtMs: atMs,
    comparedAtMs: atMs,
    newestRowId: index.newestRowId,
    mailboxes: index.mailboxes,
    folders: index.folders,
    inboxes: index.inboxes,
    envelopes: index.envelopes,
    states: index.states,
    inboxTotal: index.inboxTotal,
    missingBodies: listMissingBodies(storedRows, index),
    locateBody: index.locateBody,
  };
}

/** What there is to compare with the last sync. */
export interface MailNow {
  readonly store: StoreDb;
  readonly mailRoot: string | undefined;
  readonly versionRoot: string;
  readonly indexPath: string;
  readonly fileStamp: string;
  readonly nowMs: number;
}

/** What a glance at Apple Mail told, when it told of no news. */
type MailGlance = Pick<LastMailSync, "newestRowId" | "fileStamp" | "comparedAtMs">;

/**
 * Returns what is known now when the inboxes are as they were, or nothing. An older message that
 * was moved to an inbox shows in how much is in there. The messages themselves are only compared
 * now and then, and until that is done what Apple Mail wrote counts as not looked at.
 */
function* findNewestOfSameMail(
  last: LastMailSync,
  now: MailNow,
): Generator<void, MailGlance | undefined> {
  const { store, mailRoot, indexPath } = now;
  if (!store.tableChanges.isUnchanged(last.decisions) || hasFinishedMailMoves(store)) return;
  if (!isIndexOfLastSync(store, now)) return;
  if (describeInboxes(mailRoot) !== last.inboxes) return;
  const awaitedIds = readAwaitedMessages(store).map((message) => message.global_key);
  return yield* readEnvelopeIndexInSteps(
    indexPath,
    function* (db) {
      const newestRowId = readNewestRowId(db);
      if (newestRowId < last.newestRowId) return;
      const hasNews =
        newestRowId > last.newestRowId && hasNewInboxMail(db, last.newestRowId, awaitedIds);
      if (hasNews) return;
      if (now.nowMs - last.comparedAtMs < COMPARE_EVERY_MS) return { ...last, newestRowId };
      if (!(yield* areUnchanged(db, last.states))) return;
      return { newestRowId, fileStamp: now.fileStamp, comparedAtMs: now.nowMs };
    },
    BACKGROUND_LOCK_WAIT_MS,
  );
}

/** Whether mail is read again whatever a glance says. */
function isReadDue(last: LastMailSync, nowMs: number): boolean {
  const { fileStamp, atMs, readWholeAtMs, hasSkippedWrite } = last;
  if (fileStamp === "" || formatDayLabel(atMs, nowMs) !== "Today") return true;
  return hasSkippedWrite && nowMs - readWholeAtMs >= GLANCE_COUNTS_MS;
}

/** Returns the mail of the last sync when it is enough to read what is new since. */
export function findKnownMail(
  last: LastMailSync | undefined,
  storedRows: ReadonlyArray<StoredMailRow>,
  { nowMs, force = false }: { readonly nowMs: number; readonly force?: boolean | undefined },
): LastMailSync | undefined {
  if (force || last === undefined || last.fileStamp === "") return undefined;
  if (nowMs - last.readWholeAtMs >= GLANCE_COUNTS_MS) return undefined;
  const isAllKnown = storedRows.every((row) => last.states.has(Number(row.external_id)));
  return isAllKnown ? last : undefined;
}

function hasFoundBody(last: LastMailSync, missing: ReadonlyArray<MissingBody>): boolean {
  return missing.some(({ env, bodyRef }) => {
    const path = last.locateBody(env);
    return path !== undefined && path !== bodyRef;
  });
}

/**
 * Looks whether mail has to be read again: for a change, for a file Apple Mail has downloaded or
 * moved by now, or for the names of the days. Returns what is known from now on when it has not.
 */
export function* lookForMailNews(
  last: LastMailSync,
  now: MailNow,
): Generator<void, LastMailSync | undefined> {
  const { nowMs } = now;
  const hasWritten = last.fileStamp !== now.fileStamp;
  const hasSkippedWrite = hasWritten || last.hasSkippedWrite;
  if (isReadDue({ ...last, hasSkippedWrite }, nowMs)) return undefined;
  const glance = hasWritten ? yield* findNewestOfSameMail(last, now) : last;
  if (glance === undefined) return undefined;
  const { newestRowId, fileStamp, comparedAtMs } = glance;
  const isLookDue = nowMs - last.lookedForBodiesAtMs >= LOOK_FOR_BODIES_MS;
  if (!hasWritten && !isLookDue) return last;
  const missing = isLookDue ? last.missingBodies : last.missingBodies.slice(0, NEWEST_BODIES);
  if (hasFoundBody(last, missing)) return undefined;
  const lookedForBodiesAtMs = isLookDue ? nowMs : last.lookedForBodiesAtMs;
  const folders = hasWritten ? describeFolders(now.mailRoot) : last.folders;
  const seen = { fileStamp, folders, newestRowId, comparedAtMs };
  return { ...last, ...seen, hasSkippedWrite, lookedForBodiesAtMs };
}
