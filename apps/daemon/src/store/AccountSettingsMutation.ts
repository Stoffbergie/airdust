import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

function resolveNextMetaJson(existingJson: string, icon: string | undefined): string {
  if (icon === undefined) return existingJson;
  const parsed = parseJsonSafe<Record<string, unknown>>(existingJson, {});
  const updated: Record<string, unknown> = { ...parsed };
  const trimmed = icon.trim().slice(0, 32);
  if (trimmed.length > 0) updated["icon"] = trimmed;
  else delete updated["icon"];
  return JSON.stringify(updated);
}

/** Updates one specific account's enabled flag, label, icon, or personal classification. */
export function updateAccountSettings(
  store: StoreDb,
  input: {
    readonly accountId: string;
    readonly enabled?: boolean | undefined;
    readonly label?: string | undefined;
    readonly isPersonal?: boolean | undefined;
    readonly icon?: string | undefined;
  },
): void {
  const existing = sqlGet<{
    readonly enabled: number;
    readonly label: string;
    readonly is_personal: number;
    readonly meta_json: string;
  }>(
    store.db,
    `SELECT enabled, label, is_personal, meta_json FROM accounts WHERE id = ?`,
    input.accountId,
  );
  if (existing === undefined) return;
  let nextEnabled = existing.enabled;
  if (input.enabled !== undefined) nextEnabled = input.enabled ? 1 : 0;
  const nextLabel =
    (input.label !== undefined ? input.label.trim() : existing.label) || existing.label;
  let nextPersonal = existing.is_personal;
  if (input.isPersonal !== undefined) nextPersonal = input.isPersonal ? 1 : 0;
  const nextMetaJson = resolveNextMetaJson(existing.meta_json, input.icon);
  store.db
    .prepare(
      `UPDATE accounts SET enabled = ?, label = ?, is_personal = ?, meta_json = ? WHERE id = ?`,
    )
    .run(nextEnabled, nextLabel, nextPersonal, nextMetaJson, input.accountId);
  if (nextLabel !== existing.label) {
    store.db
      .prepare(`UPDATE inbox_items SET account_label = ? WHERE account_id = ?`)
      .run(nextLabel, input.accountId);
  }
  store.bumpRevision();
}
