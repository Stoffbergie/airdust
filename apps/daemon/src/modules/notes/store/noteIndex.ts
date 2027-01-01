import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";

/** The account of the notes read from Apple Notes. */
export const APPLE_NOTES_ACCOUNT_ID = "notes:icloud";

/** A note as it is listed, searched and read. */
export interface IndexedNoteInput {
  readonly id: string;
  readonly accountId: string;
  readonly folderKey: string;
  readonly folderName: string;
  readonly title: string;
  readonly updatedAtMs: number;
  readonly locked: boolean;
  readonly blocksJson: string;
  readonly bodyText: string;
  readonly snippet: string;
  readonly checklistDone: number;
  readonly checklistTotal: number;
  /** Something in the note could not be read yet. */
  readonly isIncomplete: boolean;
}

/** Lists a note and makes it searchable, in place of what was stored for it before. */
export function writeNoteIndex(store: StoreDb, note: IndexedNoteInput): void {
  store.db
    .prepare(
      `INSERT OR REPLACE INTO notes_index(
         id, account_id, folder_key, folder_name, title, snippet, body_text, updated_at,
         updated_time, locked, checklist_done, checklist_total, blocks_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`,
    )
    .run(
      note.id,
      note.accountId,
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
    accountId: note.accountId,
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
    bodyState: note.isIncomplete ? 0 : 1,
  });
}

/** Whether something in a note could not be read yet, such as a table that is still syncing. */
export function isNoteIncomplete(store: StoreDb, noteId: string): boolean {
  const item = sqlGet(
    store.db,
    `SELECT 1 FROM items WHERE id = ? AND body_state = 0`,
    `item-${noteId}`,
  );
  return item !== undefined;
}

/** Takes a note out of the list and the search. */
export function removeNoteIndex(store: StoreDb, noteId: string): void {
  store.db.prepare(`DELETE FROM notes_index WHERE id = ?`).run(noteId);
  store.deleteItem(`item-${noteId}`);
}
