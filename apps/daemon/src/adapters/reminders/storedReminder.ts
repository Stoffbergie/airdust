import { parseJsonSafe, sqlGet } from "../../store/queryRows.ts";
import { resolveDueTime } from "../../store/reminderDue.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { fingerprintReminder, type ReminddRecord } from "./reminddReader.ts";

export const REMINDERS_ACCOUNT_ID = "reminders:icloud";

/** Writes one reminder into `reminders_index`, and into `items` when its list is switched on. */
export function indexReminderRow(store: StoreDb, reminder: ReminddRecord, isIncluded = true): void {
  const { due, sectionName } = reminder;
  store.db
    .prepare(
      `INSERT OR REPLACE INTO reminders_index(
         id, account_id, list_key, list_name, title, due_at, is_all_day, flagged,
         completed, tags_json, section_name, notes, completed_at, provider_rev,
         is_included, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      isIncluded ? 1 : 0,
      reminder.createdAtMs,
    );
  if (isIncluded) upsertReminderItem(store, reminder);
}

/** Writes the searchable item row for one included reminder. */
function upsertReminderItem(store: StoreDb, reminder: ReminddRecord): void {
  const { due, sectionName } = reminder;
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

/** Hides cached reminders from switched-off lists while keeping them stored for later restore. */
export function hideStoredReminders(store: StoreDb, ids: ReadonlyArray<string>): number {
  let changed = 0;
  for (const id of ids) {
    const { changes } = store.db
      .prepare(
        `UPDATE reminders_index
         SET is_included = 0,
             created_at = coalesce((SELECT created_at FROM items WHERE id = ?), created_at)
         WHERE id = ? AND is_included = 1`,
      )
      .run(`item-${id}`, id);
    if (Number(changes) > 0) changed += 1;
    store.deleteItem(`item-${id}`);
  }
  return changed;
}

/** Updates cached list details for reminders moved to a switched-off list and hides them. */
export function hideMovedReminders(
  store: StoreDb,
  reminders: ReadonlyArray<Pick<ReminddRecord, "id" | "listKey" | "listName">>,
): number {
  let changed = 0;
  for (const reminder of reminders) {
    const { changes } = store.db
      .prepare(
        `UPDATE reminders_index
         SET is_included = 0,
             list_key = ?,
             list_name = ?,
             created_at = coalesce((SELECT created_at FROM items WHERE id = ?), created_at)
         WHERE id = ? AND (is_included = 1 OR list_key <> ? OR list_name <> ?)`,
      )
      .run(
        reminder.listKey,
        reminder.listName,
        `item-${reminder.id}`,
        reminder.id,
        reminder.listKey,
        reminder.listName,
      );
    if (Number(changes) > 0) {
      changed += 1;
      store.deleteItem(`item-${reminder.id}`);
    }
  }
  return changed;
}

/** Restores cached reminders whose list was switched back on and recreates their search items. */
export function restoreStoredReminders(store: StoreDb, ids: ReadonlyArray<string>): number {
  let restored = 0;
  for (const id of ids) {
    const { changes } = store.db
      .prepare(`UPDATE reminders_index SET is_included = 1 WHERE id = ? AND is_included = 0`)
      .run(id);
    if (Number(changes) === 0) continue;
    restored += 1;
    const reminder = loadStoredReminder(store, id);
    if (reminder !== undefined) upsertReminderItem(store, reminder);
  }
  return restored;
}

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
            coalesce(i.created_at, r.created_at) AS createdAtMs,
            r.flagged, r.completed, r.completed_at AS completedAt
     FROM reminders_index r LEFT JOIN items i ON i.id = 'item-' || r.id
     WHERE r.id = ? AND r.is_included = 1`,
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
