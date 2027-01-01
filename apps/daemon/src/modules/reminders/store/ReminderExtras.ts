// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { ReminderStepView } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";

const MAX_STEP_LENGTH = 500;
const HALF_CHARACTER_AT_END = /[\uD800-\uDBFF]$/u;

/** The small steps of every reminder. Apple Reminders does not know about them. */
export function queryReminderSteps(
  db: DatabaseSync,
): ReadonlyMap<string, ReadonlyArray<ReminderStepView>> {
  const rows = sqlAll<{
    readonly id: string;
    readonly reminder_id: string;
    readonly title: string;
    readonly is_done: number;
  }>(db, `SELECT id, reminder_id, title, is_done FROM reminder_steps ORDER BY position`);
  const steps = new Map<string, Array<ReminderStepView>>();
  for (const { id, reminder_id: reminderId, title, is_done: isDone } of rows) {
    const known = steps.get(reminderId) ?? [];
    steps.set(reminderId, [...known, { id, title, isDone: isDone === 1 }]);
  }
  return steps;
}

function requireReminder(store: StoreDb, reminderId: string): void {
  const row = sqlGet(
    store.db,
    `SELECT 1 FROM reminders_index WHERE id = ? AND is_included = 1`,
    reminderId,
  );
  if (row === undefined) throw new KnownFailure("This reminder is no longer in Apple Reminders");
}

export function addReminderStep(store: StoreDb, reminderId: string, typedTitle: string): void {
  requireReminder(store, reminderId);
  const title = typedTitle.trim().slice(0, MAX_STEP_LENGTH).replace(HALF_CHARACTER_AT_END, "");
  if (title.length === 0) throw new KnownFailure("Write what the step is");
  store.db
    .prepare(
      `INSERT INTO reminder_steps(id, reminder_id, title, is_done, position)
       SELECT ?, ?, ?, 0, coalesce(max(position), 0) + 1 FROM reminder_steps`,
    )
    .run(NodeCrypto.randomUUID(), reminderId, title);
  store.bumpRevision();
}

export function setReminderStepDone(store: StoreDb, stepId: string, isDone: boolean): void {
  const { changes } = store.db
    .prepare(`UPDATE reminder_steps SET is_done = ? WHERE id = ?`)
    .run(isDone ? 1 : 0, stepId);
  if (Number(changes) === 0) throw new KnownFailure("This step is no longer there");
  store.bumpRevision();
}

export function removeReminderStep(store: StoreDb, stepId: string): void {
  store.db.prepare(`DELETE FROM reminder_steps WHERE id = ?`).run(stepId);
  store.bumpRevision();
}

/** Forgets what Airdust kept about a reminder that was deleted for good. */
export function forgetReminderExtras(store: StoreDb, reminderId: string): void {
  store.db.prepare(`DELETE FROM reminder_steps WHERE reminder_id = ?`).run(reminderId);
  store.db.prepare(`DELETE FROM reminder_links WHERE reminder_id = ?`).run(reminderId);
}

/**
 * Flags a reminder in Airdust, the inbox included. macOS lets no app set the flag that Apple
 * Reminders shows.
 */
export function setReminderFlag(store: StoreDb, reminderId: string, isFlagged: boolean): void {
  requireReminder(store, reminderId);
  const inboxId = `rem-${reminderId}`;
  const flagged = isFlagged ? 1 : 0;
  store.transaction(() => {
    store.db
      .prepare(`UPDATE inbox_items SET flagged = ?, rev = rev + 1 WHERE id = ?`)
      .run(flagged, inboxId);
    store.db
      .prepare(
        `INSERT INTO local_triage_intent(inbox_id, flagged_override, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(inbox_id) DO UPDATE SET flagged_override = excluded.flagged_override,
           updated_at = excluded.updated_at`,
      )
      .run(inboxId, flagged, Date.now());
    store.bumpRevision();
  });
}
