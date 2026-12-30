// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { SafetySwitches } from "@airdust/contracts";

import { takeBackAgentReplies } from "../outbox/takeBackReplies.ts";
import { heldStateSql } from "./heldState.ts";
import { discardWaitingMailWriteback } from "./MailWritebackQueue.ts";
import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

const SAFETY_ACCOUNT_ID = "system:safety";
const SAFETY_CONTAINER_ID = "policy";

/** Why nothing can be turned on while looking at sample data. */
export const SAMPLE_MODE_REFUSAL = "This cannot be turned on in fixture mode";

/** Every switch off, as in fixture mode. */
export const ALL_OFF: SafetySwitches = {
  allowSend: false,
  allowCalendarChanges: false,
  allowMailChanges: false,
  allowChatReadMarks: false,
  allowReminderChanges: false,
};

function readSwitches(
  source: Readonly<Record<string, unknown>>,
  fallback: SafetySwitches,
): SafetySwitches {
  const read = (name: keyof SafetySwitches): boolean => {
    const value = source[name];
    return typeof value === "boolean" ? value : fallback[name];
  };
  return {
    allowSend: read("allowSend"),
    allowCalendarChanges: read("allowCalendarChanges"),
    allowMailChanges: read("allowMailChanges"),
    allowChatReadMarks: read("allowChatReadMarks"),
    allowReminderChanges: read("allowReminderChanges"),
  };
}

/**
 * Reads the stored safety switches, all off in fixture mode. A store from when one switch covered
 * calendar, mail and chats keeps that choice for all three. It never covered reminders. Until the
 * person decides otherwise, a chat read here is read on their other devices too.
 */
export function loadSafetyPolicy(
  db: DatabaseSync,
  mode: "live" | "local-fixtures",
  defaults: { readonly allowSend: boolean; readonly allowWriteback: boolean },
): SafetySwitches {
  if (mode === "local-fixtures") return ALL_OFF;
  const row = sqlGet<{ readonly cursor_value: string }>(
    db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    SAFETY_ACCOUNT_ID,
    SAFETY_CONTAINER_ID,
  );
  const stored = parseJsonSafe<Record<string, unknown>>(row?.cursor_value ?? "{}", {});
  const chosenForAll = stored["allowWriteback"];
  const changes = typeof chosenForAll === "boolean" ? chosenForAll : defaults.allowWriteback;
  return readSwitches(stored, {
    allowSend: defaults.allowSend,
    allowCalendarChanges: changes,
    allowMailChanges: changes,
    allowChatReadMarks: typeof chosenForAll === "boolean" ? chosenForAll : true,
    allowReminderChanges: false,
  });
}

/** Stores the switches named in `patch` and leaves the others as they are. */
export function updateSafetyPolicy(
  store: StoreDb,
  mode: "live" | "local-fixtures",
  patch: Readonly<Record<string, unknown>>,
): SafetySwitches {
  if (mode === "local-fixtures") {
    if (Object.values(readSwitches(patch, ALL_OFF)).includes(true)) {
      throw new Error(SAMPLE_MODE_REFUSAL);
    }
    store.setSafetyPolicy(ALL_OFF);
    return ALL_OFF;
  }
  const next = readSwitches(patch, store.safety);
  const now = Date.now();
  store.transaction(() => {
    store.db
      .prepare(
        `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(account_id, container_id)
         DO UPDATE SET cursor_value = excluded.cursor_value, updated_at = excluded.updated_at`,
      )
      .run(SAFETY_ACCOUNT_ID, SAFETY_CONTAINER_ID, JSON.stringify(next), now);
    if (!next.allowSend) {
      holdQueuedMessages(store.db);
      takeBackAgentReplies(store);
    }
    if (!next.allowMailChanges) discardWaitingMailWriteback(store);
  });
  store.setSafetyPolicy(next);
  store.bumpRevision();
  return next;
}

/** Holds the messages that were about to go, including discarded ones, when sending is off. */
export function holdQueuedMessages(db: DatabaseSync): void {
  const now = Date.now();
  db.prepare(
    `UPDATE outbox SET state = ${heldStateSql("staged_no_send")}, updated_at = ?
     WHERE state = 'pending_undo'`,
  ).run(now);
  db.prepare(
    `UPDATE outbox SET payload_json = json_set(payload_json, '$.heldAs', 'staged_no_send'),
       updated_at = ?
     WHERE state = 'cancelled' AND json_extract(payload_json, '$.heldAs') = 'pending_undo'`,
  ).run(now);
}
