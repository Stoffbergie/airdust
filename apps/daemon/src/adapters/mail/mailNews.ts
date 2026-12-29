import { formatDayLabel } from "@airdust/shared/inboxTime";

import { hasFinishedMailMoves } from "../../store/MailWritebackQueue.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { TableReads } from "../../store/TableChanges.ts";
import { BACKGROUND_LOCK_WAIT_MS, readShownEnvelopes, readNewestRowId } from "./envelopeReader.ts";
import {
  describeFolders,
  fingerprintEnvelopes,
  listMissingBodies,
  type MailIndexContents,
  type MissingBody,
} from "./mailIndexContents.ts";
import { isIndexOfLastSync } from "./mailIndexGeneration.ts";
import type { StoredMailRow } from "./mailSyncPlan.ts";
import { readInParts } from "./readInParts.ts";
import { readEnvelopeIndexInSteps } from "./sharedEnvelopeIndex.ts";

const LOOK_FOR_BODIES_MS = 60_000;
/** Mail that just came in may get its text a moment later, so the newest are looked for sooner. */
const NEWEST_BODIES = 100;
/** How long a glance is enough. It does not see everything, such as a new name of an account. */
const GLANCE_COUNTS_MS = 10 * 60_000;

/** What the last mail sync found, to tell whether there is news since. */
export interface LastMailSync extends Pick<
  MailIndexContents,
  "newestRowId" | "folders" | "fingerprint" | "locateBody"
> {
  /** Empty when mail has to be read once more. */
  readonly fileStamp: string;
  readonly atMs: number;
  /** Whether Apple Mail wrote since, of which only a glance was taken. */
  readonly hasSkippedWrite: boolean;
  readonly lookedForBodiesAtMs: number;
  /** How often the user's decisions had changed, as a sync also settles those with Mail. */
  readonly decisions: TableReads;
  readonly rowIds: ReadonlyArray<number>;
  /** The newest first. */
  readonly missingBodies: ReadonlyArray<MissingBody>;
}

/** Takes from a sync what the next one needs to tell whether there is news. */
export function rememberMail(
  index: MailIndexContents,
  storedRows: ReadonlyArray<StoredMailRow>,
  sync: Pick<LastMailSync, "fileStamp" | "atMs" | "decisions">,
): LastMailSync {
  return {
    ...sync,
    hasSkippedWrite: false,
    lookedForBodiesAtMs: sync.atMs,
    newestRowId: index.newestRowId,
    folders: index.folders,
    fingerprint: index.fingerprint,
    rowIds: index.envelopes.map(({ rowId }) => rowId),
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

/** An older message that was moved to an inbox shows in how much is in the folders. */
function* hasSameMail(last: LastMailSync, now: MailNow): Generator<void, boolean> {
  const { store, mailRoot, indexPath } = now;
  if (!store.tableChanges.isUnchanged(last.decisions) || hasFinishedMailMoves(store)) return false;
  if (!isIndexOfLastSync(store, now)) return false;
  if (describeFolders(mailRoot) !== last.folders) return false;
  return yield* readEnvelopeIndexInSteps(
    indexPath,
    function* (db) {
      if (readNewestRowId(db) !== last.newestRowId) return false;
      const envelopes = yield* readInParts(last.rowIds, (part) => readShownEnvelopes(db, part));
      return fingerprintEnvelopes(envelopes) === last.fingerprint;
    },
    BACKGROUND_LOCK_WAIT_MS,
  );
}

/** Whether mail is read again whatever a glance says. */
function isReadDue({ fileStamp, atMs, hasSkippedWrite }: LastMailSync, nowMs: number): boolean {
  if (fileStamp === "" || formatDayLabel(atMs, nowMs) !== "Today") return true;
  return hasSkippedWrite && nowMs - atMs >= GLANCE_COUNTS_MS;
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
  const { fileStamp, nowMs } = now;
  const hasWritten = last.fileStamp !== fileStamp;
  const hasSkippedWrite = hasWritten || last.hasSkippedWrite;
  if (isReadDue({ ...last, hasSkippedWrite }, nowMs)) return undefined;
  if (hasWritten && !(yield* hasSameMail(last, now))) return undefined;
  const isLookDue = nowMs - last.lookedForBodiesAtMs >= LOOK_FOR_BODIES_MS;
  if (!hasWritten && !isLookDue) return last;
  const missing = isLookDue ? last.missingBodies : last.missingBodies.slice(0, NEWEST_BODIES);
  if (hasFoundBody(last, missing)) return undefined;
  const lookedForBodiesAtMs = isLookDue ? nowMs : last.lookedForBodiesAtMs;
  return { ...last, fileStamp, hasSkippedWrite, lookedForBodiesAtMs };
}
