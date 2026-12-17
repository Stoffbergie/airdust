// @effect-diagnostics globalDate:off
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { ReminddRecord } from "./reminddReader.ts";

function formatReminderDueLabel(dueAtMs: number, nowMs: number, useUtc: boolean): string {
  const d = new Date(dueAtMs);
  const now = new Date(nowMs);
  const sameDay = useUtc
    ? d.getUTCFullYear() === now.getUTCFullYear() &&
      d.getUTCMonth() === now.getUTCMonth() &&
      d.getUTCDate() === now.getUTCDate()
    : d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
  if (sameDay) {
    const h = useUtc ? d.getUTCHours() : d.getHours();
    const m = useUtc ? d.getUTCMinutes() : d.getMinutes();
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(useUtc ? { timeZone: "UTC" } : {}),
  });
}

function upsertReminderInboxRow(
  store: StoreDb,
  rem: ReminddRecord,
  nowMs: number,
  useUtc: boolean,
): string {
  const inboxId = `rem-${rem.id}`;
  const triage = sqlGet<{ readonly state: string; readonly flagged_override: number | null }>(
    store.db,
    `SELECT state, flagged_override FROM local_triage_intent WHERE inbox_id = ?`,
    inboxId,
  );
  const dueLabel =
    rem.dueAtMs !== undefined ? formatReminderDueLabel(rem.dueAtMs, nowMs, useUtc) : "Flagged";
  const snippetParts = [rem.listName, rem.sectionName, ...rem.tags].filter(
    (part): part is string => part !== undefined && part.length > 0,
  );
  const existingRow = sqlGet<{ readonly arrived_at: number }>(
    store.db,
    `SELECT arrived_at FROM inbox_items WHERE id = ?`,
    inboxId,
  );
  const isDue = rem.dueAtMs !== undefined && rem.dueAtMs <= nowMs;
  const arrivedAt = isDue ? rem.dueAtMs : (existingRow?.arrived_at ?? nowMs);
  store.db
    .prepare(
      `INSERT OR REPLACE INTO inbox_items(
         id, account_id, account_label, source, kind, target_id, thread_id, sender, title,
         snippet, time_label, group_label, arrived_at, initials, tint, state, unread, flagged
       ) VALUES (?, 'reminders:icloud', 'Reminders', 'reminders', 'reminder', ?, ?, ?, ?, ?, ?, 'Reminders', ?, 'RM', 'c', ?, 0, ?)`,
    )
    .run(
      inboxId,
      `item-${rem.id}`,
      rem.id,
      rem.listName,
      rem.title,
      snippetParts.join(" · "),
      dueLabel,
      arrivedAt,
      triage?.state ?? "open",
      triage?.flagged_override ?? (rem.flagged ? 1 : 0),
    );
  return inboxId;
}

/** Projects open due-soon or flagged reminders into Unified Inbox when `surfaceInInbox` is enabled. */
export function syncReminderInboxRows(
  store: StoreDb,
  reminders: ReadonlyArray<ReminddRecord>,
  surfaceInInbox: boolean,
  useUtc: boolean,
): void {
  if (!surfaceInInbox) {
    store.db
      .prepare(`DELETE FROM inbox_items WHERE source = 'reminders' AND kind = 'reminder'`)
      .run();
    return;
  }
  const activeInboxIds = new Set<string>();
  const nowMs = Date.now();
  const dueHorizonMs = nowMs + 7 * 86_400_000;
  for (const rem of reminders) {
    if (rem.completed) continue;
    const isDueSoon = rem.dueAtMs !== undefined && rem.dueAtMs <= dueHorizonMs;
    if (!isDueSoon && !rem.flagged) continue;
    activeInboxIds.add(upsertReminderInboxRow(store, rem, nowMs, useUtc));
  }
  for (const row of sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM inbox_items WHERE source = 'reminders' AND kind = 'reminder'`,
  )) {
    if (!activeInboxIds.has(row.id)) {
      store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(row.id);
    }
  }
}
