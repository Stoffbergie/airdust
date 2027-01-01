// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import { parseJsonSafe, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";

/** Reads whether first-run onboarding has been completed (always true in fixture mode). */
export function queryOnboardingCompleted(
  db: DatabaseSync,
  mode: "live" | "local-fixtures",
): boolean {
  if (mode !== "live") {
    return true;
  }
  const row = sqlGet<{ readonly config_json: string }>(
    db,
    `SELECT config_json FROM source_settings WHERE id = 'onboarding'`,
  );
  const parsed = parseJsonSafe<{ readonly completed?: boolean }>(row?.config_json, {});
  return parsed.completed === true;
}

/** Persists that the user has completed or dismissed first-run onboarding. */
export function markOnboardingCompleted(store: StoreDb): void {
  store.db
    .prepare(
      `INSERT INTO source_settings(id, config_json, updated_at) VALUES ('onboarding', '{"completed":true}', ?)
       ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`,
    )
    .run(Date.now());
  store.bumpRevision();
}
