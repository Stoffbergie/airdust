import type { SourceConfigMap } from "@airdust/contracts";

import type { StoreDb } from "../../store/StoreDb.ts";
import { readFolderChoice, splitStoredIds } from "../accounts/store/storedFolders.ts";
import { rememberSwitchedOffReminderDueDates, syncReminderInboxRows } from "./reminderInboxSync.ts";
import {
  hideStoredReminders,
  loadStoredReminder,
  restoreStoredReminders,
} from "./storedReminder.ts";

export function isReminderListIncluded(
  listName: string,
  cfg: SourceConfigMap["reminders"],
  isFixture: boolean,
  listKey?: string,
): boolean {
  const chosen = readFolderChoice(cfg.choices, listKey, listName);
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

/**
 * Hides stored reminders whose list is switched off, and shows the others. Says whether any
 * changed.
 */
export function applyReminderSettings(
  store: StoreDb,
  { reminders }: SourceConfigMap,
  isFixture: boolean,
): boolean {
  const { kept, excluded } = splitStoredIds(store, {
    table: "reminders_index",
    keyColumn: "list_key",
    nameColumn: "list_name",
    isIncluded: (name, key) => isReminderListIncluded(name, reminders, isFixture, key),
  });
  rememberSwitchedOffReminderDueDates(store, excluded);
  const hiddenCount = hideStoredReminders(store, excluded);
  const restoredCount = restoreStoredReminders(store, kept);
  const shownReminders = reminders.surfaceInInbox
    ? kept.map((id) => loadStoredReminder(store, id)).filter((reminder) => reminder !== undefined)
    : [];
  const hasInboxChanged = syncReminderInboxRows(store, shownReminders, {
    surfaceInInbox: reminders.surfaceInInbox,
    unreadIds: reminders.surfaceInInbox ? [] : kept,
    switchedOffIds: excluded,
  });
  return hiddenCount + restoredCount > 0 || hasInboxChanged;
}
