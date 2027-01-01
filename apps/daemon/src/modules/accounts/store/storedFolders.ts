import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { OWN_NOTES_ACCOUNT_ID } from "../../notes/store/OwnNotes.ts";

type IndexTable = "notes_index" | "reminders_index";

/** Finds whether the person switched a folder or list on or off. */
export function readFolderChoice(
  choices: Readonly<Record<string, boolean>> | undefined,
  key: string | undefined,
  name: string,
): boolean | undefined {
  if (choices === undefined) return undefined;
  if (key !== undefined && Object.hasOwn(choices, key)) return choices[key];
  if (Object.hasOwn(choices, name)) return choices[name];
  return undefined;
}

export function removeStoredRows(
  store: StoreDb,
  table: IndexTable,
  ids: ReadonlyArray<string>,
): void {
  for (const id of ids) {
    store.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
    store.deleteItem(`item-${id}`);
  }
}

/** Splits stored rows into the ones to keep and the ones whose folder or list is switched off. */
export function splitStoredIds(
  store: StoreDb,
  options: {
    readonly table: IndexTable;
    readonly keyColumn: "folder_key" | "list_key";
    readonly nameColumn: "folder_name" | "list_name";
    readonly isIncluded: (name: string, key: string) => boolean;
  },
): { readonly kept: Array<string>; readonly excluded: Array<string> } {
  const rows = sqlAll<{ readonly id: string; readonly key: string; readonly name: string }>(
    store.db,
    `SELECT id, ${options.keyColumn} AS key, ${options.nameColumn} AS name FROM ${options.table}
     WHERE account_id <> ?`,
    OWN_NOTES_ACCOUNT_ID,
  );
  const kept = rows.filter((row) => options.isIncluded(row.name, row.key));
  const excluded = rows.filter((row) => !options.isIncluded(row.name, row.key));
  return { kept: kept.map((row) => row.id), excluded: excluded.map((row) => row.id) };
}
