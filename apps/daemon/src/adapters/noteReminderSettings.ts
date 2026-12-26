import type { SourceConfigMap } from "@airdust/contracts";

import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { OWN_NOTES_ACCOUNT_ID } from "../store/OwnNotes.ts";
import { sqlAll } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  rememberSwitchedOffReminderDueDates,
  syncReminderInboxRows,
} from "./reminders/reminderInboxSync.ts";
import {
  hideStoredReminders,
  loadStoredReminder,
  restoreStoredReminders,
} from "./reminders/storedReminder.ts";

type IndexTable = "notes_index" | "reminders_index";

function readPartChoice(
  choices: Readonly<Record<string, boolean>> | undefined,
  key: string | undefined,
  name: string,
): boolean | undefined {
  if (choices === undefined) return undefined;
  if (key !== undefined && Object.hasOwn(choices, key)) return choices[key];
  if (Object.hasOwn(choices, name)) return choices[name];
  return undefined;
}

export function isNoteFolderIncluded(
  folderName: string,
  cfg: SourceConfigMap["notes"],
  isFixture: boolean,
  folderKey?: string,
): boolean {
  const chosen = readPartChoice(cfg.choices, folderKey, folderName);
  if (chosen !== undefined) return chosen;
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
  listKey?: string,
): boolean {
  const chosen = readPartChoice(cfg.choices, listKey, listName);
  if (chosen !== undefined) return chosen;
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

/**
 * Removes stored notes and reminders that are switched off. Works without Apple's own stores, so a
 * setting also applies while they cannot be read.
 */
export function applyNoteAndReminderSettings(store: StoreDb, isFixture = false): void {
  const config = querySourceConfigs(store.db);
  const notes = splitStoredIds(store, {
    table: "notes_index",
    keyColumn: "folder_key",
    nameColumn: "folder_name",
    isIncluded: (name, key) => isNoteFolderIncluded(name, config.notes, isFixture, key),
  });
  const reminders = splitStoredIds(store, {
    table: "reminders_index",
    keyColumn: "list_key",
    nameColumn: "list_name",
    isIncluded: (name, key) => isReminderListIncluded(name, config.reminders, isFixture, key),
  });
  store.transaction(() => {
    removeStoredRows(store, "notes_index", notes.excluded);
    rememberSwitchedOffReminderDueDates(store, reminders.excluded);
    const hiddenReminders = hideStoredReminders(store, reminders.excluded);
    const restoredReminders = restoreStoredReminders(store, reminders.kept);
    const shownReminders = config.reminders.surfaceInInbox
      ? reminders.kept
          .map((id) => loadStoredReminder(store, id))
          .filter((reminder) => reminder !== undefined)
      : [];
    const hasInboxChanged = syncReminderInboxRows(store, shownReminders, {
      surfaceInInbox: config.reminders.surfaceInInbox,
      unreadIds: config.reminders.surfaceInInbox ? [] : reminders.kept,
      switchedOffIds: reminders.excluded,
    });
    const changedCount = notes.excluded.length + hiddenReminders + restoredReminders;
    if (changedCount > 0 || hasInboxChanged) store.bumpRevision();
  });
}
