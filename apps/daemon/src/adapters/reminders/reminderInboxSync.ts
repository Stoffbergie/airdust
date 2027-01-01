// @effect-diagnostics globalDate:off
import { querySourceConfigs } from "../../store/AgentDraftQueries.ts";
import { DAY_MS, sqlAll, sqlGet } from "../../store/queryRows.ts";
import {
  formatDueShort,
  isReminderOverdue,
  type ReminderDue,
  resolveDueTime,
} from "../../store/reminderDue.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { ReminddRecord } from "./reminddReader.ts";
import { loadStoredReminder } from "./storedReminder.ts";

const DUE_SOON_MS = 7 * DAY_MS;

/** Loads what is stored about each reminder, to compare it with what was read. */
export function loadIndexedReminders(store: StoreDb) {
  const rows = sqlAll<{
    readonly id: string;
    readonly list_key: string;
    readonly due_at: number | null;
    readonly provider_rev: string;
    readonly is_included: number;
    readonly completed: number;
  }>(
    store.db,
    `SELECT id, list_key, due_at, provider_rev, is_included, completed FROM reminders_index`,
  );
  return new Map(rows.map((row) => [row.id, row]));
}

const INBOX_ID_PREFIX = "rem-";

function toInboxId(reminderId: string): string {
  return `${INBOX_ID_PREFIX}${reminderId}`;
}

/** When a reminder came into the inbox. One that was taken out with its list keeps its place. */
function resolveArrivedAt(
  store: StoreDb,
  reminder: ReminddRecord,
  options: { readonly lastArrivedAt: number | undefined; readonly nowMs: number },
): number {
  const { lastArrivedAt, nowMs } = options;
  if (reminder.due !== undefined && resolveDueTime(reminder.due) <= nowMs) {
    return resolveDueTime(reminder.due);
  }
  const existing = sqlGet<{ readonly arrived_at: number }>(
    store.db,
    `SELECT arrived_at FROM inbox_items WHERE id = ?`,
    toInboxId(reminder.id),
  );
  return existing?.arrived_at ?? lastArrivedAt ?? nowMs;
}

/** Writes one reminder into the inbox and returns whether anything about it changed. */
function upsertReminderInboxRow(store: StoreDb, reminder: ReminddRecord, nowMs: number): boolean {
  const inboxId = toInboxId(reminder.id);
  const triage = sqlGet<{
    readonly state: string;
    readonly unread_override: number | null;
    readonly flagged_override: number | null;
    readonly seen_arrived_at: number | null;
  }>(
    store.db,
    `SELECT state, unread_override, flagged_override, seen_arrived_at
     FROM local_triage_intent WHERE inbox_id = ?`,
    inboxId,
  );
  const snippet = [reminder.sectionName, ...reminder.tags.map((tag) => `#${tag}`), reminder.notes]
    .filter((part) => part !== undefined && part.length > 0)
    .join(" · ");
  const result = store.db
    .prepare(
      `INSERT INTO inbox_items(
         id, account_id, account_label, source, kind, target_id, thread_id, sender, title,
         snippet, time_label, group_label, arrived_at, initials, tint, state, unread, flagged
       ) VALUES (?, 'reminders:icloud', 'Reminders', 'reminders', 'reminder', ?, ?, ?, ?, ?, ?, 'Reminders', ?, 'RM', 'c', ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         sender = excluded.sender, title = excluded.title, snippet = excluded.snippet,
         time_label = excluded.time_label, arrived_at = excluded.arrived_at,
         flagged = excluded.flagged, rev = rev + 1
       WHERE (sender, title, snippet, time_label, arrived_at, flagged) IS NOT
         (excluded.sender, excluded.title, excluded.snippet, excluded.time_label,
          excluded.arrived_at, excluded.flagged)`,
    )
    .run(
      inboxId,
      `item-${reminder.id}`,
      reminder.id,
      reminder.listName,
      reminder.title,
      snippet,
      reminder.due === undefined ? "Flagged" : formatDueShort(reminder.due, nowMs),
      resolveArrivedAt(store, reminder, {
        lastArrivedAt: triage?.seen_arrived_at ?? undefined,
        nowMs,
      }),
      triage?.state ?? "open",
      triage?.unread_override ?? 0,
      triage?.flagged_override ?? (reminder.flagged ? 1 : 0),
    );
  return Number(result.changes) > 0;
}

/** The flags set or taken off in Airdust, which count before the ones Apple Reminders has. */
function loadFlagOverrides(store: StoreDb): ReadonlyMap<string, boolean> {
  const rows = sqlAll<{ readonly inboxId: string; readonly flagged: number }>(
    store.db,
    `SELECT inbox_id AS inboxId, flagged_override AS flagged FROM local_triage_intent
     WHERE inbox_id LIKE 'rem-%' AND flagged_override IS NOT NULL`,
  );
  return new Map(rows.map((row) => [row.inboxId, row.flagged === 1]));
}

function belongsInInbox(reminder: ReminddRecord, isFlagged: boolean, nowMs: number): boolean {
  if (reminder.completed) return false;
  if (isFlagged) return true;
  if (reminder.due === undefined) return false;
  return (
    isReminderOverdue(reminder.due, nowMs) || resolveDueTime(reminder.due) <= nowMs + DUE_SOON_MS
  );
}

/**
 * Brings a settled, archived or snoozed reminder back once its new due date arrives. One deleted
 * from the inbox stays away.
 */
export function returnReminderWhenDue(store: StoreDb, reminderId: string, due: ReminderDue): void {
  const inboxId = toInboxId(reminderId);
  const nowMs = Date.now();
  const dueTime = resolveDueTime(due);
  const isDue = dueTime <= nowMs;
  const state = isDue ? "open" : "snoozed";
  store.db
    .prepare(
      `UPDATE local_triage_intent
       SET state = ?, snoozed_until = ?, snooze_label = ?, seen_due_at = ?
       WHERE inbox_id = ? AND state NOT IN ('open', 'deleted')`,
    )
    .run(
      state,
      isDue ? null : dueTime,
      isDue ? null : formatDueShort(due, nowMs),
      due.dueAt,
      inboxId,
    );
  store.db
    .prepare(
      `UPDATE inbox_items SET state = ?, rev = rev + 1 WHERE id = ? AND state NOT IN ('open', 'deleted')`,
    )
    .run(state, inboxId);
}

/** Keeps the last indexed due time on triaged reminders before a switched-off list drops them. */
export function rememberSwitchedOffReminderDueDates(
  store: StoreDb,
  reminderIds: ReadonlyArray<string>,
): void {
  if (reminderIds.length === 0) return;
  store.db
    .prepare(
      `UPDATE local_triage_intent
       SET seen_due_at = (
         SELECT due_at FROM reminders_index WHERE 'rem-' || id = local_triage_intent.inbox_id
       )
       WHERE inbox_id IN (SELECT 'rem-' || value FROM json_each(?))`,
    )
    .run(JSON.stringify(reminderIds));
}

/**
 * Whether a reminder's due date changed since it was last indexed, or since its list was switched
 * off while triaged.
 */
export function hasReminderDateChanged(
  store: StoreDb,
  indexed: ReadonlyMap<string, { readonly due_at: number | null }>,
  reminder: ReminddRecord,
): boolean {
  const nextDueAt = reminder.due?.dueAt ?? null;
  if (indexed.has(reminder.id)) return indexed.get(reminder.id)?.due_at !== nextDueAt;
  const triage = sqlGet<{ readonly state: string; readonly seen_due_at: number | null }>(
    store.db,
    `SELECT state, seen_due_at FROM local_triage_intent WHERE inbox_id = ?`,
    toInboxId(reminder.id),
  );
  return (
    triage !== undefined &&
    triage.state !== "open" &&
    triage.state !== "deleted" &&
    triage.seen_due_at !== nextDueAt
  );
}

/**
 * Takes a reminder out of the inbox. When its list is switched off, its place is kept for when the
 * list comes back.
 */
function removeReminderInboxRow(store: StoreDb, inboxId: string, isListOff: boolean): void {
  store.db
    .prepare(
      `INSERT INTO local_triage_intent(inbox_id, state, updated_at, seen_arrived_at)
       SELECT id, state, ?, iif(?, arrived_at, NULL) FROM inbox_items WHERE id = ?
       ON CONFLICT(inbox_id) DO UPDATE SET seen_arrived_at = excluded.seen_arrived_at`,
    )
    .run(Date.now(), isListOff ? 1 : 0, inboxId);
  store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(inboxId);
}

/** Clears waiting-to-return markers for reminders that no longer belong in the inbox. */
export function clearDeletedReminderMarkers(
  store: StoreDb,
  presentReminders: ReadonlyArray<ReminddRecord>,
): void {
  const nowMs = Date.now();
  const overrides = loadFlagOverrides(store);
  const eligibleInboxIds = presentReminders
    .filter((reminder) => {
      const inboxId = toInboxId(reminder.id);
      return belongsInInbox(reminder, overrides.get(inboxId) ?? reminder.flagged, nowMs);
    })
    .map((reminder) => toInboxId(reminder.id));
  store.db
    .prepare(
      `UPDATE local_triage_intent SET seen_arrived_at = NULL
       WHERE inbox_id LIKE 'rem-%' AND seen_arrived_at IS NOT NULL
         AND inbox_id NOT IN (SELECT value FROM json_each(?))`,
    )
    .run(JSON.stringify(eligibleInboxIds));
  const openInboxIds = presentReminders
    .filter((reminder) => !reminder.completed)
    .map((reminder) => toInboxId(reminder.id));
  store.db
    .prepare(
      `UPDATE local_triage_intent SET seen_due_at = NULL
       WHERE inbox_id LIKE 'rem-%' AND seen_due_at IS NOT NULL
         AND inbox_id NOT IN (SELECT value FROM json_each(?))`,
    )
    .run(JSON.stringify(openInboxIds));
}

/** Shows open reminders that are flagged or due soon in the inbox. Returns whether it changed. */
export function syncReminderInboxRows(
  store: StoreDb,
  reminders: ReadonlyArray<ReminddRecord>,
  options: {
    readonly surfaceInInbox: boolean;
    /** Stored reminders whose store could not be read this time. */
    readonly unreadIds: ReadonlyArray<string>;
    /** Existing reminders hidden only because their list is switched off. */
    readonly switchedOffIds?: ReadonlyArray<string> | undefined;
  },
): boolean {
  const nowMs = Date.now();
  const overrides = loadFlagOverrides(store);
  const isFlagged = ({ id, flagged }: ReminddRecord) => overrides.get(toInboxId(id)) ?? flagged;
  const shown = options.surfaceInInbox
    ? reminders.filter((reminder) => belongsInInbox(reminder, isFlagged(reminder), nowMs))
    : [];
  let hasChanged = false;
  for (const reminder of shown) {
    hasChanged = upsertReminderInboxRow(store, reminder, nowMs) || hasChanged;
  }
  const shownIds = new Set(shown.map((reminder) => toInboxId(reminder.id)));
  const unreadIds = new Set(options.unreadIds.map(toInboxId));
  const readIds = new Set(reminders.map((reminder) => toInboxId(reminder.id)));
  const switchedOffIds = new Set((options.switchedOffIds ?? []).map(toInboxId));
  const existing = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM inbox_items WHERE source = 'reminders' AND kind = 'reminder'`,
  );
  for (const { id } of existing) {
    if (shownIds.has(id) || (options.surfaceInInbox && unreadIds.has(id))) continue;
    const isListOff =
      switchedOffIds.has(id) || (!options.surfaceInInbox && (readIds.has(id) || unreadIds.has(id)));
    removeReminderInboxRow(store, id, isListOff);
    hasChanged = true;
  }
  return hasChanged;
}

/** Shows one reminder in the inbox or takes it out, and leaves the others as they are. */
export function syncReminderInboxRow(store: StoreDb, reminder: ReminddRecord): void {
  const otherIds = [...loadIndexedReminders(store).keys()].filter((id) => id !== reminder.id);
  const { surfaceInInbox } = querySourceConfigs(store.db).reminders;
  syncReminderInboxRows(store, [reminder], { surfaceInInbox, unreadIds: otherIds });
}

/** Brings the inbox in line with what is stored about a reminder. */
export function refreshReminderInboxRow(store: StoreDb, reminderId: string): void {
  const reminder = loadStoredReminder(store, reminderId);
  if (reminder !== undefined) syncReminderInboxRow(store, reminder);
}

/** Does the same for a row of the inbox. Leaves it alone when it is not a reminder. */
export function refreshInboxRowOfReminder(store: StoreDb, inboxId: string): void {
  if (!inboxId.startsWith(INBOX_ID_PREFIX)) return;
  refreshReminderInboxRow(store, inboxId.slice(INBOX_ID_PREFIX.length));
}
