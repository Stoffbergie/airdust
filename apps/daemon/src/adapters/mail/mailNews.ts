import { formatDayLabel } from "@airdust/shared/inboxTime";

import type { StoreDb } from "../../store/StoreDb.ts";
import type { TableReads } from "../../store/TableChanges.ts";
import { BACKGROUND_LOCK_WAIT_MS, withEnvelopeIndex } from "./envelopeReader.ts";
import {
  describeFolders,
  listMissingBodies,
  type MailIndexContents,
  type MissingBody,
} from "./mailIndexContents.ts";
import type { StoredMailRow } from "./mailSyncPlan.ts";
import { glanceAtMail } from "./newestMailReader.ts";

const LOOK_FOR_BODIES_MS = 60_000;
/** Mail that just came in may get its text a moment later, so the newest are looked for sooner. */
const NEWEST_BODIES = 100;
/** How long a glance is enough. It does not see everything, such as a new name of an account. */
const GLANCE_COUNTS_MS = 10 * 60_000;

/** What the last mail sync found, to tell whether there is news since. */
export interface LastMailSync extends Pick<
  MailIndexContents,
  "newestRowId" | "folders" | "glance" | "locateBody"
> {
  /** Empty when mail has to be read once more. */
  readonly fileStamp: string;
  readonly atMs: number;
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
    lookedForBodiesAtMs: sync.atMs,
    newestRowId: index.newestRowId,
    folders: index.folders,
    glance: index.glance,
    rowIds: index.envelopes.map(({ rowId }) => rowId),
    missingBodies: listMissingBodies(storedRows, index),
    locateBody: index.locateBody,
  };
}

/** What there is to compare with the last sync. */
export interface MailNow {
  readonly store: StoreDb;
  readonly mailRoot: string | undefined;
  readonly indexPath: string;
  readonly fileStamp: string;
  readonly nowMs: number;
}

/** An older message that was moved to an inbox shows in how much is in the folders. */
function hasSameMail(last: LastMailSync, { store, mailRoot, indexPath }: MailNow): boolean {
  if (!store.tableChanges.isUnchanged(last.decisions)) return false;
  if (describeFolders(mailRoot) !== last.folders) return false;
  const glance = withEnvelopeIndex(
    indexPath,
    (db) => glanceAtMail(db, last.rowIds),
    BACKGROUND_LOCK_WAIT_MS,
  );
  return glance === last.glance;
}

/**
 * Looks whether mail has to be read again: for a change, for a file Apple Mail has downloaded or
 * moved by now, or for the names of the days. Returns what is known from now on when it has not.
 */
export function lookForMailNews(last: LastMailSync, now: MailNow): LastMailSync | undefined {
  const { fileStamp, nowMs } = now;
  if (last.fileStamp === "" || formatDayLabel(last.atMs, nowMs) !== "Today") return undefined;
  const hasWritten = last.fileStamp !== fileStamp;
  if (hasWritten) {
    const isGlanceEnough = nowMs - last.atMs < GLANCE_COUNTS_MS;
    if (!isGlanceEnough || !hasSameMail(last, now)) return undefined;
  }
  const isLookDue = nowMs - last.lookedForBodiesAtMs >= LOOK_FOR_BODIES_MS;
  if (!hasWritten && !isLookDue) return last;
  const missing = isLookDue ? last.missingBodies : last.missingBodies.slice(0, NEWEST_BODIES);
  if (missing.some(({ env, bodyRef }) => last.locateBody(env) !== bodyRef)) return undefined;
  return { ...last, fileStamp, lookedForBodiesAtMs: isLookDue ? nowMs : last.lookedForBodiesAtMs };
}
