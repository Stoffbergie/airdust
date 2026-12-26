// @effect-diagnostics globalDate:off
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import { resolveDueTime } from "../store/reminderDue.ts";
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
  loadIndexedReminders,
  returnReminderWhenDue,
  syncReminderInboxRow,
  syncReminderInboxRows,
} from "./reminders/reminderInboxSync.ts";
import { loadRemovedReminderIds } from "./reminders/reminderRemovals.ts";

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

const NOTES_ACCOUNT_ID = "notes:icloud";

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
  store.db
    .prepare(
      `INSERT OR REPLACE INTO notes_index(
         id, account_id, folder_key, folder_name, title, snippet, body_text, updated_at,
         updated_time, locked, checklist_done, checklist_total, blocks_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`,
    )
    .run(
      note.id,
      NOTES_ACCOUNT_ID,
      note.folderKey,
      note.folderName,
      note.title,
      note.snippet,
      note.bodyText,
      note.updatedAtMs,
      note.locked ? 1 : 0,
      note.checklistDone,
      note.checklistTotal,
      note.blocksJson,
    );
  store.deleteItem(`item-${note.id}`);
  store.upsertItem({
    id: `item-${note.id}`,
    accountId: NOTES_ACCOUNT_ID,
    source: "notes",
    kind: "note",
    threadId: note.id,
    containerId: note.folderKey,
    externalId: note.id,
    globalKey: note.id,
    senderSubjectId: "notes:self",
    senderName: note.folderName,
    senderEmail: "",
    senderInitials: "NT",
    senderTint: "b",
    createdAt: note.updatedAtMs,
    subject: note.title,
    snippet: note.snippet,
    bodyText: note.bodyText,
    bodyState: note.isBodyMissing || note.isAttachmentMissing ? 0 : 1,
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
            n.locked = 1 OR n.blocks_json <> '' AS hasBlocks
     FROM notes_index n LEFT JOIN items i ON i.id = 'item-' || n.id`,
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
  return !note.isAttachmentMissing || withStoredBody(store, note).blocksJson !== note.blocksJson;
}

const REMINDERS_ACCOUNT_ID = "reminders:icloud";

function indexReminderRow(store: StoreDb, reminder: ReminddRecord): void {
  const { due, sectionName } = reminder;
  store.db
    .prepare(
      `INSERT OR REPLACE INTO reminders_index(
         id, account_id, list_key, list_name, title, due_at, is_all_day, flagged,
         completed, tags_json, section_name, notes, completed_at, provider_rev
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      reminder.id,
      REMINDERS_ACCOUNT_ID,
      reminder.listKey,
      reminder.listName,
      reminder.title,
      due?.dueAt ?? null,
      due?.isAllDay === true ? 1 : 0,
      reminder.flagged ? 1 : 0,
      reminder.completed ? 1 : 0,
      JSON.stringify(reminder.tags),
      sectionName ?? null,
      reminder.notes,
      reminder.completedAtMs ?? null,
      fingerprintReminder(reminder),
    );
  store.deleteItem(`item-${reminder.id}`);
  store.upsertItem({
    id: `item-${reminder.id}`,
    accountId: REMINDERS_ACCOUNT_ID,
    source: "reminders",
    kind: "reminder",
    threadId: reminder.id,
    containerId: reminder.listKey,
    externalId: reminder.id,
    globalKey: reminder.id,
    senderSubjectId: "reminders:self",
    senderName: reminder.listName,
    senderEmail: "",
    senderInitials: "RM",
    senderTint: "c",
    createdAt: due === undefined ? reminder.createdAtMs : resolveDueTime(due),
    subject: reminder.title,
    snippet: [sectionName, reminder.notes].filter(Boolean).join(" · ").slice(0, 140),
    bodyText: [sectionName, reminder.notes, ...reminder.tags].filter(Boolean).join("\n"),
    bodyState: 1,
  });
}

/**
 * Shows a reminder from a copy while Apple Reminders cannot be read, unless its list is switched
 * off. The next read corrects it.
 */
export function showReminderFromCopy(store: StoreDb, reminder: ReminddRecord): void {
  const cfg = querySourceConfigs(store.db).reminders;
  if (!isReminderListIncluded(reminder.listName, cfg, false)) return;
  store.transaction(() => {
    indexReminderRow(store, reminder);
    syncReminderInboxRow(store, reminder);
    store.bumpRevision();
  });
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
  const isIncluded = (note: AppleNoteSummary) =>
    isNoteFolderIncluded(note.folderName, cfg, isFixture);
  const isCurrent = (note: AppleNoteSummary) => isSameNoteVersion(note, indexed.get(note.id));
  const { notes, changed: readNotes } = readAppleNotes(
    (note) => isIncluded(note) && (!isCurrent(note) || indexed.get(note.id)?.isIncomplete === true),
    notesDbPath,
  );
  const changed = readNotes.filter(
    (note) => !isCurrent(note) || hasMoreText(store, note, indexed.get(note.id)),
  );
  const currentIds = new Set(notes.filter(isIncluded).map((note) => note.id));
  const removedIds = [...indexed.keys()].filter((id) => !currentIds.has(id));
  if (changed.length === 0 && removedIds.length === 0) return;
  store.transaction(() => {
    ensureSystemAccount(store, NOTES_ACCOUNT_ID, "notes", "Apple Notes");
    for (const note of changed) indexNoteRow(store, note);
    removeStoredRows(store, "notes_index", removedIds);
    store.bumpRevision();
  });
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
  const beingRemoved = loadRemovedReminderIds(store, readout);
  const reminders = readout.reminders.filter(
    (reminder) =>
      isReminderListIncluded(reminder.listName, cfg, isFixture) && !beingRemoved.has(reminder.id),
  );
  const changed = reminders.filter(
    (reminder) => indexed.get(reminder.id)?.provider_rev !== fingerprintReminder(reminder),
  );
  const currentIds = new Set(reminders.map((reminder) => reminder.id));
  const missing = [...indexed.values()].filter((row) => !currentIds.has(row.id));
  const isUnread = (row: { readonly list_key: string }) =>
    readout.readError !== undefined && !readout.listKeys.has(row.list_key);
  const unreadIds = missing.filter(isUnread).map((row) => row.id);
  const removedIds = missing.filter((row) => !isUnread(row)).map((row) => row.id);
  store.transaction(() => {
    if (changed.length > 0) {
      ensureSystemAccount(store, REMINDERS_ACCOUNT_ID, "reminders", "Apple Reminders");
    }
    for (const reminder of changed) {
      const { id, due } = reminder;
      const hasNewDate = indexed.has(id) && indexed.get(id)?.due_at !== due?.dueAt;
      indexReminderRow(store, reminder);
      if (due !== undefined && hasNewDate) returnReminderWhenDue(store, id, due);
    }
    removeStoredRows(store, "reminders_index", removedIds);
    const hasInboxChanged = syncReminderInboxRows(store, reminders, {
      surfaceInInbox: cfg.surfaceInInbox,
      unreadIds,
    });
    if (changed.length + removedIds.length > 0 || hasInboxChanged) store.bumpRevision();
  });
  if (readout.readError !== undefined) throw readout.readError;
}
