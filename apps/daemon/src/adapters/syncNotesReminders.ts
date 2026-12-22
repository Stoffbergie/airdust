// @effect-diagnostics globalDate:off
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

import type { SourceConfigMap } from "@airdust/contracts";

import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  type AppleNoteSummary,
  type DecodedAppleNote,
  DEFAULT_NOTES_DB,
  readAppleNotes,
} from "./notes/noteStoreReader.ts";
import { type ReminddRecord, readReminddStores } from "./reminders/reminddReader.ts";
import { syncReminderInboxRows } from "./reminders/reminderInboxSync.ts";

function formatShortTime(ts: number, useUtc: boolean): string {
  const d = new Date(ts);
  const h = useUtc ? d.getUTCHours() : d.getHours();
  const m = useUtc ? d.getUTCMinutes() : d.getMinutes();
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function isNoteFolderIncluded(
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

function isReminderListIncluded(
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
    signatureText: "",
  });
}

const NOTES_ACCOUNT_ID = "notes:icloud";

/** Shows the text stored earlier while Notes cannot provide the current one. */
function withStoredBody(store: StoreDb, note: DecodedAppleNote): DecodedAppleNote {
  const stored = sqlGet<
    Pick<DecodedAppleNote, "bodyText" | "snippet" | "checklistDone" | "checklistTotal">
  >(
    store.db,
    `SELECT body_text AS bodyText, snippet, checklist_done AS checklistDone,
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
         updated_time, locked, checklist_done, checklist_total
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)`,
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
}

function loadIndexedNotes(store: StoreDb): Map<string, IndexedNote> {
  const rows = sqlAll<
    Omit<IndexedNote, "locked" | "isIncomplete"> & {
      readonly locked: number;
      readonly isIncomplete: number;
    }
  >(
    store.db,
    `SELECT n.id, n.folder_key AS folderKey, n.folder_name AS folderName, n.title,
            n.updated_at AS updatedAtMs, n.locked, coalesce(i.body_state, 0) = 0 AS isIncomplete
     FROM notes_index n LEFT JOIN items i ON i.id = 'item-' || n.id`,
  );
  return new Map(
    rows.map((row) => [
      row.id,
      { ...row, locked: row.locked === 1, isIncomplete: row.isIncomplete === 1 },
    ]),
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
function hasMoreText(store: StoreDb, note: DecodedAppleNote): boolean {
  if (note.isBodyMissing) return false;
  return !note.isAttachmentMissing || withStoredBody(store, note).bodyText !== note.bodyText;
}

function indexReminderRow(
  store: StoreDb,
  accountId: string,
  rem: ReminddRecord,
  useUtc: boolean,
): void {
  const dueLabel = rem.dueAtMs !== undefined ? formatShortTime(rem.dueAtMs, useUtc) : null;
  store.db
    .prepare(
      `INSERT OR REPLACE INTO reminders_index(
         id, account_id, list_key, list_name, title, due_at, due_label, flagged,
         completed, tags_json, section_name, provider_rev
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      rem.id,
      accountId,
      rem.listKey,
      rem.listName,
      rem.title,
      rem.dueAtMs ?? null,
      dueLabel,
      rem.flagged ? 1 : 0,
      rem.completed ? 1 : 0,
      JSON.stringify(rem.tags),
      rem.sectionName ?? null,
      rem.providerRev,
    );
  store.upsertItem({
    id: `item-${rem.id}`,
    accountId,
    source: "reminders",
    kind: "reminder",
    threadId: rem.id,
    containerId: rem.listKey,
    externalId: rem.id,
    globalKey: rem.id,
    senderSubjectId: "reminders:self",
    senderName: rem.listName,
    senderEmail: "",
    senderInitials: "RM",
    senderTint: "c",
    createdAt: rem.dueAtMs ?? Date.now(),
    subject: rem.title,
    snippet: `${rem.listName}${rem.sectionName !== undefined ? ` · ${rem.sectionName}` : ""}`,
    bodyText: `${rem.title} ${rem.tags.join(" ")}`,
    bodyState: 1,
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
  const changed = readNotes.filter((note) => !isCurrent(note) || hasMoreText(store, note));
  const currentIds = new Set(notes.filter(isIncluded).map((note) => note.id));
  const removedIds = [...indexed.keys()].filter((id) => !currentIds.has(id));
  if (changed.length === 0 && removedIds.length === 0) return;
  store.transaction(() => {
    ensureSystemAccount(store, NOTES_ACCOUNT_ID, "notes", "Apple Notes");
    for (const note of changed) indexNoteRow(store, note);
    for (const id of removedIds) {
      store.db.prepare(`DELETE FROM notes_index WHERE id = ?`).run(id);
      store.deleteItem(`item-${id}`);
    }
    store.bumpRevision();
  });
}

/** Syncs Apple Reminders read-only from `remindd` SQLite into `reminders_index` and FTS5. */
export function syncRemindersFromDisk(
  store: StoreDb,
  remindersDir?: string,
  isFixture = false,
): number {
  const cfg = querySourceConfigs(store.db).reminders;
  const reminders = readReminddStores(remindersDir).filter((rem) =>
    isReminderListIncluded(rem.listName, cfg, isFixture),
  );
  store.transaction(() => {
    const activeIds = new Set(reminders.map((r) => r.id));
    if (reminders.length > 0) {
      ensureSystemAccount(store, "reminders:icloud", "reminders", "Apple Reminders");
      for (const rem of reminders) {
        indexReminderRow(store, "reminders:icloud", rem, isFixture);
      }
    }
    const existing = sqlAll<{ readonly id: string }>(store.db, `SELECT id FROM reminders_index`);
    let removed = 0;
    for (const row of existing) {
      if (!activeIds.has(row.id)) {
        store.db.prepare(`DELETE FROM reminders_index WHERE id = ?`).run(row.id);
        store.deleteItem(`item-${row.id}`);
        removed += 1;
      }
    }
    syncReminderInboxRows(store, reminders, cfg.surfaceInInbox, isFixture);
    if (reminders.length > 0 || removed > 0) {
      store.bumpRevision();
    }
  });
  return reminders.length;
}
