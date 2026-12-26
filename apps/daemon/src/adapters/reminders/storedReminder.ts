import { parseJsonSafe, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { ReminddRecord } from "./reminddReader.ts";

/** Puts a stored reminder together again, the way it was read from Apple Reminders. */
export function loadStoredReminder(store: StoreDb, reminderId: string): ReminddRecord | undefined {
  const row = sqlGet<{
    readonly listKey: string;
    readonly listName: string;
    readonly sectionName: string | null;
    readonly title: string;
    readonly notes: string;
    readonly tagsJson: string;
    readonly dueAt: number | null;
    readonly isAllDay: number;
    readonly createdAtMs: number | null;
    readonly flagged: number;
    readonly completed: number;
    readonly completedAt: number | null;
  }>(
    store.db,
    `SELECT r.list_key AS listKey, r.list_name AS listName, r.section_name AS sectionName, r.title,
            r.notes, r.tags_json AS tagsJson, r.due_at AS dueAt, r.is_all_day AS isAllDay,
            i.created_at AS createdAtMs, r.flagged, r.completed, r.completed_at AS completedAt
     FROM reminders_index r LEFT JOIN items i ON i.id = 'item-' || r.id WHERE r.id = ?`,
    reminderId,
  );
  if (row === undefined) return undefined;
  return {
    id: reminderId,
    listKey: row.listKey,
    listName: row.listName,
    sectionName: row.sectionName ?? undefined,
    title: row.title,
    notes: row.notes,
    tags: parseJsonSafe<Array<string>>(row.tagsJson, []),
    due: row.dueAt === null ? undefined : { dueAt: row.dueAt, isAllDay: row.isAllDay === 1 },
    createdAtMs: row.createdAtMs ?? 0,
    flagged: row.flagged === 1,
    completed: row.completed === 1,
    completedAtMs: row.completedAt ?? undefined,
  };
}
