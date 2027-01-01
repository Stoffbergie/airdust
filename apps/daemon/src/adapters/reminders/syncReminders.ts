// @effect-diagnostics globalDate:off
import { querySourceConfigs } from "../../store/AgentDraftQueries.ts";
import { rememberReminderLists } from "../../store/FolderPartInventory.ts";
import { followReminder, releaseDeletedReminder } from "../../store/noteTasks.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { removeStoredRows } from "../storedFolders.ts";
import { ensureSystemAccount, isSystemAccountOff } from "../systemAccount.ts";
import { syncWhenChanged } from "../unchangedSource.ts";
import {
  DEFAULT_REMINDERS_DIR,
  fingerprintReminder,
  listReminddFiles,
  type ReminddRecord,
  readReminddStores,
} from "./reminddReader.ts";
import {
  clearDeletedReminderMarkers,
  hasReminderDateChanged,
  loadIndexedReminders,
  rememberSwitchedOffReminderDueDates,
  returnReminderWhenDue,
  syncReminderInboxRow,
  syncReminderInboxRows,
} from "./reminderInboxSync.ts";
import { isReminderListIncluded } from "./reminderLists.ts";
import { loadRemovedReminderIds } from "./reminderRemovals.ts";
import { hideMovedReminders, indexReminderRow, REMINDERS_ACCOUNT_ID } from "./storedReminder.ts";

/**
 * Restores a reminder from a copy while Apple Reminders cannot be read, keeping it hidden when its
 * list is switched off. The next read corrects it.
 */
export function showReminderFromCopy(store: StoreDb, reminder: ReminddRecord): void {
  const cfg = querySourceConfigs(store.db).reminders;
  const isIncluded = isReminderListIncluded(reminder.listName, cfg, false, reminder.listKey);
  store.transaction(() => {
    indexReminderRow(store, reminder, isIncluded);
    if (isIncluded) {
      syncReminderInboxRow(store, reminder);
      store.bumpRevision();
    }
  });
}

function indexChangedReminders(
  store: StoreDb,
  indexed: ReadonlyMap<string, { readonly due_at: number | null }>,
  changed: ReadonlyArray<ReminddRecord>,
): void {
  if (changed.length > 0) {
    ensureSystemAccount(store, REMINDERS_ACCOUNT_ID, "reminders", "Apple Reminders");
  }
  for (const reminder of changed) {
    const hasNewDate = !reminder.completed && hasReminderDateChanged(store, indexed, reminder);
    indexReminderRow(store, reminder);
    if (reminder.due !== undefined && hasNewDate) {
      returnReminderWhenDue(store, reminder.id, reminder.due);
    }
  }
}

/** Shows in the notes what changed in the reminders that were made from a line there. */
function updateNoteLines(
  store: StoreDb,
  changed: ReadonlyArray<ReminddRecord>,
  deletedIds: ReadonlyArray<string>,
): void {
  const nowMs = Date.now();
  for (const { id, completed, due } of changed) {
    followReminder(store, { reminderId: id, isDone: completed, due }, nowMs);
  }
  for (const reminderId of deletedIds) {
    releaseDeletedReminder(store, reminderId, nowMs);
  }
}

function planReminderSync(
  indexed: ReturnType<typeof loadIndexedReminders>,
  kept: ReadonlyArray<ReminddRecord>,
  options: {
    readonly isIncluded: (reminder: ReminddRecord) => boolean;
    readonly readListKeys: ReadonlySet<string>;
    readonly hasReadError: boolean;
  },
) {
  const reminders = kept.filter(options.isIncluded);
  const switchedOff = kept.filter((r) => !options.isIncluded(r));
  const switchedOffById = new Map(switchedOff.map((r) => [r.id, r]));
  const changed = reminders.filter((reminder) => {
    const existing = indexed.get(reminder.id);
    return (
      existing === undefined ||
      existing.is_included === 0 ||
      existing.provider_rev !== fingerprintReminder(reminder)
    );
  });
  const currentIds = new Set(reminders.map((reminder) => reminder.id));
  const missing = [...indexed.values()].filter((row) => !currentIds.has(row.id));
  const isUnread = (row: { readonly list_key: string }) =>
    options.hasReadError && !options.readListKeys.has(row.list_key);
  const dropped = missing.filter((row) => !isUnread(row));
  const gone = dropped.filter((row) => !switchedOffById.has(row.id));
  return {
    reminders,
    changed,
    unreadIds: missing.filter(isUnread).map((row) => row.id),
    switchedOffIds: switchedOff.map((r) => r.id),
    newlyHiddenIds: dropped
      .filter((row) => switchedOffById.has(row.id) && row.is_included === 1)
      .map((row) => row.id),
    hiddenReminders: dropped.flatMap((row) => {
      const current = switchedOffById.get(row.id);
      return current === undefined ? [] : [current];
    }),
    deletedIds: gone.map((row) => row.id),
    /** Without those that were done, as only the newest of them are read. */
    deletedOpenIds: gone.filter((row) => row.completed === 0).map((row) => row.id),
  };
}

/**
 * Brings the stored reminders in line with Apple Reminders and shows due ones in the inbox. Throws
 * after storing what it could read when one of the stores is unreadable, or when all are gone.
 */
export function syncRemindersFromDisk(
  store: StoreDb,
  remindersDir = DEFAULT_REMINDERS_DIR,
  isFixture = false,
): void {
  const indexed = loadIndexedReminders(store);
  const readout = readReminddStores(remindersDir);
  if (readout === undefined) {
    if (indexed.size === 0) return;
    throw new Error("The Apple Reminders stores were read before but cannot be found now.");
  }
  const cfg = querySourceConfigs(store.db).reminders;
  if (cfg.isOff === true || isSystemAccountOff(store, REMINDERS_ACCOUNT_ID)) return;
  rememberReminderLists(store, readout.reminders, {
    lists: readout.lists,
    readListKeys: readout.listKeys,
    partial: readout.readError !== undefined,
  });
  const beingRemoved = loadRemovedReminderIds(store, readout);
  const kept = readout.reminders.filter((reminder) => !beingRemoved.has(reminder.id));
  const plan = planReminderSync(indexed, kept, {
    isIncluded: (r) => isReminderListIncluded(r.listName, cfg, isFixture, r.listKey),
    readListKeys: readout.listKeys,
    hasReadError: readout.readError !== undefined,
  });
  store.transaction(() => {
    indexChangedReminders(store, indexed, plan.changed);
    rememberSwitchedOffReminderDueDates(store, plan.newlyHiddenIds);
    const hiddenCount = hideMovedReminders(store, plan.hiddenReminders);
    removeStoredRows(store, "reminders_index", plan.deletedIds);
    updateNoteLines(store, plan.changed, plan.deletedOpenIds);
    const hasInboxChanged = syncReminderInboxRows(store, plan.reminders, {
      surfaceInInbox: cfg.surfaceInInbox,
      unreadIds: plan.unreadIds,
      switchedOffIds: plan.switchedOffIds,
    });
    if (readout.readError === undefined) clearDeletedReminderMarkers(store, kept);
    if (plan.changed.length + plan.deletedIds.length + hiddenCount > 0 || hasInboxChanged) {
      store.bumpRevision();
    }
  });
  if (readout.readError !== undefined) throw readout.readError;
}

/** Reads Apple Reminders again when it wrote something, or when what is stored changed. */
export function syncChangedReminders(store: StoreDb): void {
  const source = { name: "reminders", databases: listReminddFiles() };
  syncWhenChanged(store, source, () => syncRemindersFromDisk(store));
}
