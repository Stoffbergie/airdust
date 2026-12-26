// @effect-diagnostics globalDate:off
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { rememberNoteFolders, rememberReminderLists } from "../store/FolderPartInventory.ts";
import { APPLE_NOTES_ACCOUNT_ID, writeNoteIndex } from "../store/noteIndex.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  isNoteFolderIncluded,
  isReminderListIncluded,
  removeStoredRows,
} from "./noteReminderSettings.ts";
import {
  type AppleNoteSummary,
  type DecodedAppleNote,
  DEFAULT_NOTES_DB,
  readAppleNotes,
} from "./notes/noteStoreReader.ts";
import {
  DEFAULT_REMINDERS_DIR,
  fingerprintReminder,
  type ReminddRecord,
  readReminddStores,
} from "./reminders/reminddReader.ts";
import {
  clearDeletedReminderMarkers,
  hasReminderDateChanged,
  loadIndexedReminders,
  rememberSwitchedOffReminderDueDates,
  returnReminderWhenDue,
  syncReminderInboxRow,
  syncReminderInboxRows,
} from "./reminders/reminderInboxSync.ts";
import { loadRemovedReminderIds } from "./reminders/reminderRemovals.ts";
import {
  hideMovedReminders,
  indexReminderRow,
  REMINDERS_ACCOUNT_ID,
} from "./reminders/storedReminder.ts";

function ensureSystemAccount(
  store: StoreDb,
  accountId: string,
  source: "notes" | "reminders",
  displayName: string,
): void {
  if (store.getAccountSeq(accountId) !== undefined) {
    return;
  }
  store.upsertAccount({
    id: accountId,
    source,
    displayName,
    label: source === "notes" ? "Notes" : "Reminders",
    address: `iCloud ${source === "notes" ? "Notes" : "Reminders"}`,
    isPersonal: false,
    freshness: "live",
    enabled: true,
  });
}

type NoteBody = Pick<
  DecodedAppleNote,
  "blocksJson" | "bodyText" | "snippet" | "checklistDone" | "checklistTotal"
>;

/** Shows the text stored earlier while Notes cannot provide the current one. */
function withStoredBody(store: StoreDb, note: DecodedAppleNote): DecodedAppleNote {
  const stored = sqlGet<NoteBody>(
    store.db,
    `SELECT blocks_json AS blocksJson, body_text AS bodyText, snippet, checklist_done AS checklistDone,
            checklist_total AS checklistTotal
     FROM notes_index WHERE id = ? AND locked = 0`,
    note.id,
  );
  return { ...note, ...stored };
}

function indexNoteRow(store: StoreDb, readNote: DecodedAppleNote): void {
  const note = readNote.isBodyMissing ? withStoredBody(store, readNote) : readNote;
  writeNoteIndex(store, {
    ...note,
    accountId: APPLE_NOTES_ACCOUNT_ID,
    isIncomplete: note.isBodyMissing || note.isAttachmentMissing,
  });
}

interface IndexedNote extends AppleNoteSummary {
  readonly isIncomplete: boolean;
  /** Whether all words were found, also by a version that did not keep how they look. */
  readonly hasAllText: boolean;
}

function loadIndexedNotes(store: StoreDb): Map<string, IndexedNote> {
  const rows = sqlAll<
    Omit<IndexedNote, "locked" | "isIncomplete" | "hasAllText"> & {
      readonly locked: number;
      readonly hasAllText: number;
      readonly hasBlocks: number;
    }
  >(
    store.db,
    `SELECT n.id, n.folder_key AS folderKey, n.folder_name AS folderName, n.title,
            n.updated_at AS updatedAtMs, n.locked,
            coalesce(i.body_state, 0) = 1 AS hasAllText,
            n.locked = 1 OR (n.blocks_json <> '' AND NOT (n.title = '' AND n.blocks_json = '[]')) AS hasBlocks
     FROM notes_index n LEFT JOIN items i ON i.id = 'item-' || n.id
     WHERE n.account_id = ?`,
    APPLE_NOTES_ACCOUNT_ID,
  );
  return new Map(
    rows.map(({ hasBlocks, ...row }) => {
      const hasAllText = row.hasAllText === 1;
      const isIncomplete = !hasAllText || hasBlocks === 0;
      return [row.id, { ...row, locked: row.locked === 1, hasAllText, isIncomplete }];
    }),
  );
}

function isSameNoteVersion(note: AppleNoteSummary, indexed: AppleNoteSummary | undefined): boolean {
  return (
    indexed !== undefined &&
    indexed.updatedAtMs === note.updatedAtMs &&
    indexed.folderKey === note.folderKey &&
    indexed.folderName === note.folderName &&
    indexed.title === note.title &&
    indexed.locked === note.locked
  );
}

/** Whether a note read again, because something in it was missing, now has more than is stored. */
function hasMoreText(
  store: StoreDb,
  note: DecodedAppleNote,
  indexed: IndexedNote | undefined,
): boolean {
  if (note.isBodyMissing) return false;
  if (note.isAttachmentMissing && indexed?.hasAllText === true) return false;
  if (indexed?.hasAllText === true && withStoredBody(store, note).blocksJson === note.blocksJson) {
    return false;
  }
  return !note.isAttachmentMissing || withStoredBody(store, note).blocksJson !== note.blocksJson;
}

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

function isSystemAccountOff(store: StoreDb, accountId: string): boolean {
  return (
    sqlGet<{ readonly enabled: number }>(
      store.db,
      `SELECT enabled FROM accounts WHERE id = ?`,
      accountId,
    )?.enabled === 0
  );
}

/**
 * Brings the stored notes in line with Apple Notes, reading only the notes that changed. Throws
 * when a store that was read before is gone.
 */
export function syncNotesFromDisk(
  store: StoreDb,
  notesDbPath = DEFAULT_NOTES_DB,
  isFixture = false,
): void {
  const indexed = loadIndexedNotes(store);
  if (!NodeFS.existsSync(notesDbPath)) {
    if (indexed.size === 0) return;
    throw new Error("The Apple Notes store was read before but cannot be found now.");
  }
  const cfg = querySourceConfigs(store.db).notes;
  if (cfg.isOff === true || isSystemAccountOff(store, APPLE_NOTES_ACCOUNT_ID)) return;
  const isIncluded = (note: AppleNoteSummary) =>
    isNoteFolderIncluded(note.folderName, cfg, isFixture, note.folderKey);
  const isCurrent = (note: AppleNoteSummary) => isSameNoteVersion(note, indexed.get(note.id));
  const {
    folders,
    notes,
    changed: readNotes,
  } = readAppleNotes(
    (note) => isIncluded(note) && (!isCurrent(note) || indexed.get(note.id)?.isIncomplete === true),
    notesDbPath,
  );
  rememberNoteFolders(store, notes, folders);
  const changed = readNotes.filter(
    (note) => !isCurrent(note) || hasMoreText(store, note, indexed.get(note.id)),
  );
  const currentIds = new Set(notes.filter(isIncluded).map((note) => note.id));
  const removedIds = [...indexed.keys()].filter((id) => !currentIds.has(id));
  if (changed.length === 0 && removedIds.length === 0) return;
  store.transaction(() => {
    ensureSystemAccount(store, APPLE_NOTES_ACCOUNT_ID, "notes", "Apple Notes");
    for (const note of changed) indexNoteRow(store, note);
    removeStoredRows(store, "notes_index", removedIds);
    store.bumpRevision();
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
    deletedIds: dropped.filter((row) => !switchedOffById.has(row.id)).map((row) => row.id),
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
