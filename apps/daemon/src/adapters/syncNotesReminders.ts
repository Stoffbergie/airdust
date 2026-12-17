// @effect-diagnostics globalDate:off
import type { SourceConfigMap } from "@airdust/contracts";

import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { sqlAll } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type DecodedAppleNote, readAppleNotes } from "./notes/noteStoreReader.ts";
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

function indexNoteRow(
  store: StoreDb,
  accountId: string,
  note: DecodedAppleNote,
  useUtc: boolean,
): void {
  store.db
    .prepare(
      `INSERT OR REPLACE INTO notes_index(
         id, account_id, folder_key, folder_name, title, snippet, body_text, updated_at,
         updated_time, locked, checklist_done, checklist_total
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      note.id,
      accountId,
      note.folderKey,
      note.folderName,
      note.title,
      note.snippet,
      note.locked ? "" : note.bodyText,
      note.updatedAtMs,
      formatShortTime(note.updatedAtMs, useUtc),
      note.locked ? 1 : 0,
      note.checklistDone,
      note.checklistTotal,
    );
  if (note.locked) {
    store.deleteItem(`item-${note.id}`);
    return;
  }
  store.upsertItem({
    id: `item-${note.id}`,
    accountId,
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
    bodyState: 1,
    richIr: {
      text: note.bodyText,
      checklistDone: note.checklistDone,
      checklistTotal: note.checklistTotal,
    },
  });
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

/** Syncs Apple Notes read-only from `NoteStore.sqlite` into `notes_index` and per-account FTS5. */
export function syncNotesFromDisk(store: StoreDb, notesDbPath?: string, isFixture = false): number {
  const cfg = querySourceConfigs(store.db).notes;
  const notes = readAppleNotes(notesDbPath).filter((note) =>
    isNoteFolderIncluded(note.folderName, cfg, isFixture),
  );
  store.transaction(() => {
    const activeIds = new Set(notes.map((n) => n.id));
    if (notes.length > 0) {
      ensureSystemAccount(store, "notes:icloud", "notes", "Apple Notes");
      for (const note of notes) {
        indexNoteRow(store, "notes:icloud", note, isFixture);
      }
    }
    const existing = sqlAll<{ readonly id: string }>(store.db, `SELECT id FROM notes_index`);
    let removed = 0;
    for (const row of existing) {
      if (!activeIds.has(row.id)) {
        store.db.prepare(`DELETE FROM notes_index WHERE id = ?`).run(row.id);
        store.deleteItem(`item-${row.id}`);
        removed += 1;
      }
    }
    if (notes.length > 0 || removed > 0) {
      store.bumpRevision();
    }
  });
  return notes.length;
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
