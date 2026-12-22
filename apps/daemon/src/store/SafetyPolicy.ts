// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import { heldStateSql } from "./heldState.ts";
import { discardWaitingMailWriteback } from "./MailWritebackQueue.ts";
import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

const SAFETY_ACCOUNT_ID = "system:safety";
const SAFETY_CONTAINER_ID = "policy";

/** Runtime safety policy governing native writeback and outbound message delivery. */
export interface SafetyPolicyState {
  readonly allowSend: boolean;
  readonly allowWriteback: boolean;
}

/** Reads the persisted runtime safety policy, hard-clamping both flags off in fixture mode. */
export function loadSafetyPolicy(
  db: DatabaseSync,
  mode: "live" | "local-fixtures",
  defaults: SafetyPolicyState,
): SafetyPolicyState {
  if (mode === "local-fixtures") {
    return { allowSend: false, allowWriteback: false };
  }
  const row = sqlGet<{ readonly cursor_value: string }>(
    db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    SAFETY_ACCOUNT_ID,
    SAFETY_CONTAINER_ID,
  );
  if (row === undefined) {
    return {
      allowSend: defaults.allowSend,
      allowWriteback: defaults.allowWriteback,
    };
  }
  const parsed = parseJsonSafe<Partial<SafetyPolicyState>>(row.cursor_value, {});
  return {
    allowSend: typeof parsed.allowSend === "boolean" ? parsed.allowSend : defaults.allowSend,
    allowWriteback:
      typeof parsed.allowWriteback === "boolean" ? parsed.allowWriteback : defaults.allowWriteback,
  };
}

/** Persists updated runtime safety flags in SQLite and synchronizes `StoreDb` in memory. */
export function updateSafetyPolicy(
  store: StoreDb,
  mode: "live" | "local-fixtures",
  patch: {
    readonly allowSend?: boolean | undefined;
    readonly allowWriteback?: boolean | undefined;
  },
): SafetyPolicyState {
  if (mode === "local-fixtures") {
    if (patch.allowSend === true || patch.allowWriteback === true) {
      throw new Error(
        "Outbound sending and updates to Mail, Calendar and chat apps cannot be enabled in fixture mode",
      );
    }
    store.setSafetyPolicy({ allowSend: false, allowWriteback: false });
    return { allowSend: false, allowWriteback: false };
  }
  const next: SafetyPolicyState = {
    allowSend: patch.allowSend ?? store.allowSend,
    allowWriteback: patch.allowWriteback ?? store.allowWriteback,
  };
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
      store.db
        .prepare(
          `UPDATE outbox SET state = ${heldStateSql("staged_no_send")}, updated_at = ?
           WHERE state = 'pending_undo'`,
        )
        .run(now);
    }
    if (!next.allowWriteback) discardWaitingMailWriteback(store);
  });
  store.setSafetyPolicy(next);
  store.bumpRevision();
  return next;
}
