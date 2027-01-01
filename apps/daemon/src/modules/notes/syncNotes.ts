// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { syncWhenChanged } from "../../sync/unchangedSource.ts";
import { rememberNoteFolders } from "../accounts/store/FolderPartInventory.ts";
import { removeStoredRows } from "../accounts/store/storedFolders.ts";
import { ensureSystemAccount, isSystemAccountOff } from "../accounts/systemAccount.ts";
import { querySourceConfigs } from "../agents/store/drafts/AgentDraftQueries.ts";
import { isNoteFolderIncluded } from "./noteFolders.ts";
import {
  type AppleNoteSummary,
  type DecodedAppleNote,
  DEFAULT_NOTES_DB,
  readAppleNotes,
} from "./noteStoreReader.ts";
import { APPLE_NOTES_ACCOUNT_ID, writeNoteIndex } from "./store/noteIndex.ts";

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

/** Reads Apple Notes again when it wrote something, or when what is stored changed. */
export function syncChangedNotes(store: StoreDb): void {
  const source = { name: "notes", databases: [DEFAULT_NOTES_DB] };
  syncWhenChanged(store, source, () => syncNotesFromDisk(store));
}
