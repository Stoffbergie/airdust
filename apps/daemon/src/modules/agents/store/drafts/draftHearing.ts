// @effect-diagnostics globalDate:off
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";

/** One draft of one connection. */
interface OwnDraft {
  readonly connectionId: string;
  readonly id: string;
}

/** What a connection heard about a draft of its own, and what it does not see in its state. */
export interface DraftHearing {
  /** The mark of the last news it heard, or empty when it heard none. */
  readonly heard: string;
  /** Which of the chats that share the connection wrote it, when that is known. */
  readonly session: string | null;
  /** What the person wants to be different, in their own words, until the draft is changed. */
  readonly feedback: string | null;
  readonly changedAtMs: number;
  /** What sending it ended with, when that failed. */
  readonly failure: string | null;
  /** What went out, when the person changed the words. */
  readonly changedText: string | null;
  /** Whether it would go out by itself, and waits for the person instead since it was stopped. */
  readonly isReturned: boolean;
  /** Whether it was sent and nothing says yet that it arrived. That can still be found out. */
  readonly isUnconfirmed: boolean;
  /** What became of the other parts of a long message, once the first one went out. */
  readonly otherParts: "onTheirWay" | "notSent" | "sent";
}

interface DraftHearingRow extends Omit<
  DraftHearing,
  "isReturned" | "isUnconfirmed" | "otherParts"
> {
  readonly isReturned: number;
  readonly isUnconfirmed: number;
  readonly sentOutboxId: string | null;
}

/** A long message goes out in parts, of which only the first one names its draft. */
function readOtherParts(store: StoreDb, outboxId: string): DraftHearing["otherParts"] {
  const states = sqlAll<{ readonly state: string }>(
    store.db,
    `SELECT state FROM outbox WHERE payload_json ->> '$.partOf' = ? AND state != 'confirmed'`,
    outboxId,
  ).map(({ state }) => state);
  if (states.length === 0) return "sent";
  const isHeld = states.some((state) => ["failed", "staged_no_send", "cancelled"].includes(state));
  return isHeld ? "notSent" : "onTheirWay";
}

/** What the mark of a draft starts with once its connection heard what the person wants changed. */
export const FEEDBACK_HEARD = "feedback: ";
export const IS_FEEDBACK_HEARD_SQL = `coalesce(heard, '') LIKE '${FEEDBACK_HEARD}%'`;

/** What the person asked for about a draft, as it is stored. */
export interface FeedbackRow {
  readonly feedback: string | null;
  readonly done_feedback: string | null;
  readonly heard: string | null;
}

/** Says what the person asked for, whether its connection heard it, and what it changed last. */
export function describeFeedback({ feedback, done_feedback, heard }: FeedbackRow) {
  return {
    feedback: feedback ?? undefined,
    isFeedbackHeard: heard?.startsWith(FEEDBACK_HEARD) === true,
    doneFeedback: done_feedback ?? undefined,
  };
}

/** The mark of a draft that its own connection took back. */
export const TAKEN_BACK = "taken back";

/** A message that is stopped and its draft that waits again are changed together. */
const SAME_MOMENT_MS = 1_000;
const DAY_MS = 24 * 60 * 60_000;

/**
 * Lists what a connection wrote and can still get news about. What was discarded can come back for
 * a while. Drafts from before this was kept never get any.
 */
export function listDraftsToHearOf(store: StoreDb, connectionId: string): ReadonlyArray<string> {
  return sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT inbox_id AS id FROM drafts
     WHERE agent_id = ? AND heard IS NOT NULL AND heard != 'sent'
       AND (heard NOT IN ('discarded', '${TAKEN_BACK}') OR updated_at > ?)
     ORDER BY updated_at`,
    connectionId,
    Date.now() - DAY_MS,
  ).map(({ id }) => id);
}

export function readDraftHearing(
  store: StoreDb,
  { connectionId, id }: OwnDraft,
): DraftHearing | undefined {
  const row = sqlGet<DraftHearingRow>(
    store.db,
    `SELECT coalesce(d.heard, '') AS heard, d.agent_session AS session, d.feedback,
            max(d.updated_at, coalesce(o.updated_at, 0), coalesce(t.updated_at, 0)) AS changedAtMs,
            o.provider_ref AS failure,
            iif(o.state = 'confirmed', o.id, NULL) AS sentOutboxId,
            coalesce(o.state = 'uncertain'
              OR (o.state = 'cancelled' AND o.payload_json ->> '$.heldAs' = 'uncertain'), 0)
              AS isUnconfirmed,
            coalesce(d.state = 'pending_review' AND o.state = 'cancelled'
              AND o.payload_json ->> '$.sentByAgent' = 1
              AND d.updated_at < o.updated_at + ${String(SAME_MOMENT_MS)}, 0) AS isReturned,
            iif(d.is_text_changed_here,
              coalesce(o.payload_json ->> '$.firstText.body', o.payload_json ->> '$.closingText',
                       o.payload_json ->> '$.body', d.closing_text), NULL) AS changedText
     FROM drafts d LEFT JOIN outbox o ON o.payload_json ->> '$.inboxId' = d.inbox_id
     LEFT JOIN local_triage_intent t ON t.inbox_id = d.inbox_id
     WHERE d.inbox_id = ? AND d.agent_id = ? ORDER BY o.created_at DESC LIMIT 1`,
    id,
    connectionId,
  );
  if (row === undefined) return undefined;
  const { isReturned, isUnconfirmed, sentOutboxId, ...hearing } = row;
  const otherParts = sentOutboxId === null ? "sent" : readOtherParts(store, sentOutboxId);
  return {
    ...hearing,
    isReturned: isReturned === 1,
    isUnconfirmed: isUnconfirmed === 1,
    otherParts,
  };
}

/** Keeps what a connection heard, so that it is told once, also after a restart. */
export function noteDraftHeard(store: StoreDb, { connectionId, id }: OwnDraft, mark: string): void {
  store.db
    .prepare(`UPDATE drafts SET heard = ? WHERE inbox_id = ? AND agent_id = ?`)
    .run(mark, id, connectionId);
  store.bumpRevision();
}

/** Keeps which chat of a connection wrote a draft, so that the news goes there first. */
export function noteDraftSession(
  store: StoreDb,
  { connectionId, id }: OwnDraft,
  session: string,
): void {
  store.db
    .prepare(`UPDATE drafts SET agent_session = ? WHERE inbox_id = ? AND agent_id = ?`)
    .run(session, id, connectionId);
}

const LONGEST_FEEDBACK = 2_000;

/**
 * Keeps what the person wants to be different about a draft that waits, for the connection that
 * wrote it. Empty feedback takes back what was said before.
 */
export function giveDraftFeedback(
  store: StoreDb,
  { inboxId, feedback }: { readonly inboxId: string; readonly feedback: string },
): void {
  const words = feedback.trim();
  if (words.length > LONGEST_FEEDBACK) throw new KnownFailure("This is too long for feedback");
  const { changes } = store.db
    .prepare(
      `UPDATE drafts SET feedback = ?, done_feedback = NULL, heard = '', updated_at = ?
       WHERE inbox_id = ? AND state = 'pending_review' AND agent_id IN (SELECT id FROM connections)`,
    )
    .run(words === "" ? null : words, Date.now(), inboxId);
  if (changes === 0) throw new KnownFailure("This draft was already approved or discarded");
  store.bumpRevision();
}
