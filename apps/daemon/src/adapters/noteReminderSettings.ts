import type { SourceConfigMap } from "@airdust/contracts";

import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { sqlAll } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { syncReminderInboxRows } from "./reminders/reminderInboxSync.ts";

type IndexTable = "notes_index" | "reminders_index";

export function isNoteFolderIncluded(
  folderName: string,
  cfg: SourceConfigMap["notes"],
  isFixture: boolean,
): boolean {
  const lower = folderName.toLowerCase();
  if (lower.includes("personal") || lower.includes("private")) {
    return cfg.folders.personal;
  }
  if (!isFixture) return true;
  if (lower.includes("meeting")) {
    return cfg.folders.meetings;
  }
  return cfg.folders.work;
}

export function isReminderListIncluded(
  listName: string,
  cfg: SourceConfigMap["reminders"],
  isFixture: boolean,
): boolean {
  const lower = listName.toLowerCase();
  if (lower.includes("personal") || lower.includes("private")) {
    return cfg.lists.personal;
  }
  if (!isFixture) return true;
  if (lower.includes("follow")) {
    return cfg.lists.followups;
  }
  return cfg.lists.work;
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
function splitStoredIds(
  store: StoreDb,
  options: {
    readonly table: IndexTable;
    readonly nameColumn: "folder_name" | "list_name";
    readonly isIncluded: (name: string) => boolean;
  },
): { readonly kept: Array<string>; readonly excluded: Array<string> } {
  const rows = sqlAll<{ readonly id: string; readonly name: string }>(
    store.db,
    `SELECT id, ${options.nameColumn} AS name FROM ${options.table}`,
  );
  const kept = rows.filter((row) => options.isIncluded(row.name));
  const excluded = rows.filter((row) => !options.isIncluded(row.name));
  return { kept: kept.map((row) => row.id), excluded: excluded.map((row) => row.id) };
}

/**
 * Removes stored notes and reminders that are switched off. Works without Apple's own stores, so a
 * setting also applies while they cannot be read.
 */
export function applyNoteAndReminderSettings(store: StoreDb): void {
  const config = querySourceConfigs(store.db);
  const notes = splitStoredIds(store, {
    table: "notes_index",
    nameColumn: "folder_name",
    isIncluded: (name) => isNoteFolderIncluded(name, config.notes, false),
  });
  const reminders = splitStoredIds(store, {
    table: "reminders_index",
    nameColumn: "list_name",
    isIncluded: (name) => isReminderListIncluded(name, config.reminders, false),
  });
  store.transaction(() => {
    removeStoredRows(store, "notes_index", notes.excluded);
    removeStoredRows(store, "reminders_index", reminders.excluded);
    const hasInboxChanged = syncReminderInboxRows(store, [], {
      surfaceInInbox: config.reminders.surfaceInInbox,
      unreadIds: reminders.kept,
    });
    const removedCount = notes.excluded.length + reminders.excluded.length;
    if (removedCount > 0 || hasInboxChanged) store.bumpRevision();
  });
}
