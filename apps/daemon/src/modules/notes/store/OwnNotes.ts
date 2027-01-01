import type { DatabaseSync } from "node:sqlite";

import type { NoteBlock, NoteDocument, NoteSaveResult } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";
import { blocksToText, boundIndent, summarizeBlocks } from "@airdust/shared/notes/noteText";

import { parseJsonSafe, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { removeNoteIndex, writeNoteIndex } from "./noteIndex.ts";
import { findNewPlace, listPagesInside } from "./notePages.ts";

/** The account of notes made in Airdust, apart from Apple Notes so that access is given to each. */
export const OWN_NOTES_ACCOUNT_ID = "notes:airdust";
const OWN_NOTE_ID_PATTERN = /^note-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const KEEP_DELETED_MS = 30 * 86_400_000;

interface OwnNoteRow {
  readonly title: string;
  readonly blocks_json: string;
  readonly revision: number;
  readonly deleted_at: number | null;
  readonly save_id: string | null;
}

/** What a window wants to keep, and the revision its text was based on. */
export interface NoteEdit {
  readonly id: string;
  /** 0 for a note that is new. */
  readonly baseRevision: number;
  /** Names this save, so that a window whose answer got lost knows its own text again. */
  readonly saveId?: string | undefined;
  readonly title: string;
  readonly blocks: ReadonlyArray<NoteBlock>;
  /** The page a new note is made inside of. A note that exists stays where it is. */
  readonly parentId?: string | undefined;
}

function readRow(db: DatabaseSync, noteId: string): OwnNoteRow | undefined {
  return sqlGet<OwnNoteRow>(
    db,
    `SELECT title, blocks_json, revision, deleted_at, save_id FROM own_notes WHERE id = ?`,
    noteId,
  );
}

function toDocument(noteId: string, row: OwnNoteRow): NoteDocument {
  const stored = parseJsonSafe<Array<NoteBlock>>(row.blocks_json, []);
  const blocks = stored.map((block) =>
    block.indent === undefined ? block : { ...block, indent: boundIndent(block.indent) },
  );
  return {
    id: noteId,
    title: row.title,
    blocks,
    revision: row.revision,
    ...(row.save_id === null ? {} : { saveId: row.save_id }),
  };
}

/** Reads a note made in Airdust, unless it is deleted. */
export function readOwnNote(db: DatabaseSync, noteId: string): NoteDocument | undefined {
  const row = readRow(db, noteId);
  return row === undefined || row.deleted_at !== null ? undefined : toDocument(noteId, row);
}

function ensureOwnNotesAccount(store: StoreDb): void {
  if (store.getAccountSeq(OWN_NOTES_ACCOUNT_ID) !== undefined) return;
  store.upsertAccount({
    id: OWN_NOTES_ACCOUNT_ID,
    source: "notes",
    displayName: "Airdust notes",
    label: "Airdust notes",
    address: "Notes made in Airdust",
    isPersonal: false,
    freshness: "live",
    enabled: true,
  });
}

function indexOwnNote(store: StoreDb, note: NoteDocument, updatedAtMs: number): void {
  writeNoteIndex(store, {
    ...summarizeBlocks(note.blocks),
    id: note.id,
    accountId: OWN_NOTES_ACCOUNT_ID,
    folderKey: "folder:airdust",
    folderName: "Airdust",
    title: note.title,
    updatedAtMs,
    locked: false,
    blocksJson: JSON.stringify(note.blocks),
    bodyText: blocksToText(note.blocks),
    isIncomplete: false,
  });
}

interface DeletedNoteRow extends OwnNoteRow {
  readonly updated_at: number;
  readonly deleted_at: number;
}

function readDeletedRow(db: DatabaseSync, noteId: string): DeletedNoteRow | undefined {
  return sqlGet<DeletedNoteRow>(
    db,
    `SELECT title, blocks_json, revision, deleted_at, save_id, updated_at FROM own_notes
     WHERE id = ? AND deleted_at IS NOT NULL`,
    noteId,
  );
}

/** Brings back the pages inside a note that were deleted together with it. */
function restorePagesInside(store: StoreDb, noteId: string, deletedAt: number): void {
  const restorePage = store.db.prepare(`UPDATE own_notes SET deleted_at = NULL WHERE id = ?`);
  for (const id of listPagesInside(store.db, noteId, deletedAt)) {
    const page = readDeletedRow(store.db, id);
    if (page === undefined) continue;
    restorePage.run(id);
    indexOwnNote(store, toDocument(id, page), page.updated_at);
  }
}

/**
 * Keeps an edited note. When another window saved since, nothing is written and the answer holds
 * the text of that window, to be joined with this one. New words in a note that was deleted in the
 * meantime bring it back, so they are not lost. The same words sent again do not.
 */
export function saveOwnNote(store: StoreDb, edit: NoteEdit, nowMs: number): NoteSaveResult {
  if (!OWN_NOTE_ID_PATTERN.test(edit.id))
    throw new KnownFailure("This note cannot be changed here.");
  const blocksJson = JSON.stringify(edit.blocks);
  ensureOwnNotesAccount(store);
  return store.transaction(() => {
    const row = readRow(store.db, edit.id);
    const isSame = row?.title === edit.title && row.blocks_json === blocksJson;
    if (isSame) return { revision: row.revision };
    if (row !== undefined && row.revision !== edit.baseRevision) {
      return { revision: row.revision, conflict: toDocument(edit.id, row) };
    }
    const revision = edit.baseRevision + 1;
    if (row !== undefined && row.deleted_at !== null) {
      restorePagesInside(store, edit.id, row.deleted_at);
    }
    const { parentId, position } = findNewPlace(store.db, edit.parentId);
    store.db
      .prepare(
        `INSERT INTO own_notes(id, title, blocks_json, revision, created_at, updated_at, save_id,
           parent_id, position)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, blocks_json = excluded.blocks_json,
           revision = excluded.revision, updated_at = excluded.updated_at, deleted_at = NULL,
           save_id = excluded.save_id`,
      )
      .run(
        edit.id,
        edit.title,
        blocksJson,
        revision,
        nowMs,
        nowMs,
        edit.saveId ?? null,
        parentId,
        position,
      );
    indexOwnNote(store, edit, nowMs);
    store.bumpRevision();
    return { revision };
  });
}

/** Gives every deletion a time of its own, which tells the pages that were deleted together. */
function findOwnDeletionTime(db: DatabaseSync, nowMs: number): number {
  const last = sqlGet<{ readonly at: number | null }>(
    db,
    `SELECT max(deleted_at) AS at FROM own_notes`,
  );
  return Math.max(nowMs, (last?.at ?? 0) + 1);
}

/**
 * Deletes a note made in Airdust with the pages inside it. They can be brought back for 30 days.
 * With `onlyIfEmpty` a note that another window changed or moved meanwhile, or put a page in,
 * stays.
 */
export function deleteOwnNote(
  store: StoreDb,
  noteId: string,
  { nowMs, onlyIfEmpty }: { readonly nowMs: number; readonly onlyIfEmpty: boolean },
): void {
  store.transaction(() => {
    const pageIds = listPagesInside(store.db, noteId, null);
    const deletedAt = findOwnDeletionTime(store.db, nowMs);
    if (onlyIfEmpty && pageIds.length > 0) return;
    const { changes } = store.db
      .prepare(
        `UPDATE own_notes SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL
         AND (? = 0 OR (revision <= 1 AND title = '' AND blocks_json = '[]'
           AND NOT EXISTS (SELECT 1 FROM flagged_notes WHERE note_id = own_notes.id)))`,
      )
      .run(deletedAt, noteId, onlyIfEmpty ? 1 : 0);
    if (changes === 0) return;
    const deletePage = store.db.prepare(`UPDATE own_notes SET deleted_at = ? WHERE id = ?`);
    for (const pageId of pageIds) deletePage.run(deletedAt, pageId);
    for (const id of [noteId, ...pageIds]) removeNoteIndex(store, id);
    store.bumpRevision();
  });
}

/** Brings a deleted note back as it was, with the pages that were deleted together with it. */
export function restoreOwnNote(store: StoreDb, noteId: string): void {
  ensureOwnNotesAccount(store);
  store.transaction(() => {
    const row = readDeletedRow(store.db, noteId);
    if (row === undefined) {
      if (readOwnNote(store.db, noteId) !== undefined) return;
      throw new KnownFailure("This note was deleted over 30 days ago and is gone.");
    }
    restorePagesInside(store, noteId, row.deleted_at);
    store.db.prepare(`UPDATE own_notes SET deleted_at = NULL WHERE id = ?`).run(noteId);
    indexOwnNote(store, toDocument(noteId, row), row.updated_at);
    store.bumpRevision();
  });
}

/** Flags a note, or takes the flag away. The flag of an Apple note is only kept in Airdust. */
export function setNoteFlag(
  store: StoreDb,
  noteId: string,
  change: { readonly isFlagged: boolean; readonly nowMs: number },
): void {
  store.transaction(() => {
    store.db.prepare(`DELETE FROM flagged_notes WHERE note_id = ?`).run(noteId);
    if (change.isFlagged) {
      store.db
        .prepare(`INSERT INTO flagged_notes(note_id, flagged_at) VALUES (?, ?)`)
        .run(noteId, change.nowMs);
    }
    store.bumpRevision();
  });
}

/** Tells whether any note made in Airdust has a file, also one that was deleted. */
export function isFileInOwnNotes(db: DatabaseSync, fileId: string): boolean {
  const row = sqlGet(db, `SELECT 1 FROM own_notes WHERE instr(blocks_json, ?) > 0 LIMIT 1`, fileId);
  return row !== undefined;
}

/** Removes notes deleted over 30 days ago, and lists the files that the other notes still use. */
export function purgeDeletedNotes(store: StoreDb, nowMs: number): ReadonlySet<string> {
  const oldestMs = nowMs - KEEP_DELETED_MS;
  store.transaction(() => {
    store.db
      .prepare(
        `DELETE FROM flagged_notes
         WHERE note_id IN (SELECT id FROM own_notes WHERE deleted_at < ?)`,
      )
      .run(oldestMs);
    store.db.prepare(`DELETE FROM own_notes WHERE deleted_at < ?`).run(oldestMs);
  });
  const rows = sqlAll<{ readonly blocks_json: string }>(
    store.db,
    `SELECT blocks_json FROM own_notes WHERE instr(blocks_json, '"file":') > 0`,
  );
  return new Set(
    rows.flatMap((row) =>
      parseJsonSafe<Array<NoteBlock>>(row.blocks_json, []).flatMap((block) => block.file?.id ?? []),
    ),
  );
}
