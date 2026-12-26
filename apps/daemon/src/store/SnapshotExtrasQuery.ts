import type { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  ContactSuggestionView,
  NoteSummaryView,
  OutboxEntryView,
  ReminderSummaryView,
} from "@airdust/contracts";

import { SENDS_AT_SQL } from "../outbox/sendGrace.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import { formatDueLong, resolveDueTime } from "./reminderDue.ts";
import { queryReminderSteps } from "./ReminderExtras.ts";
import { formatSearchRecencyTime } from "./searchScoring.ts";
import { foldKeepingSymbols } from "./searchText.ts";

/** Whether the account of a note, a reminder or a contact is switched on. */
export const IS_SWITCHED_ON_SQL = `account_id IN (SELECT id FROM accounts WHERE enabled = 1)`;
const TEAMS_ID_WITH_AT_PATTERN = "[0-9]*:*@*";
const IS_MAIL_ADDRESS_SQL = `value_norm LIKE '%@%' AND value_norm NOT GLOB '${TEAMS_ID_WITH_AT_PATTERN}'`;

/** Lists notes for the workspace snapshot, most recently changed first. */
export function queryNoteSummaries(db: DatabaseSync, nowMs: number): Array<NoteSummaryView> {
  return sqlAll<{
    readonly id: string;
    readonly folder_name: string;
    readonly title: string;
    readonly snippet: string;
    readonly updated_at: number;
    readonly locked: number;
    readonly checklist_done: number;
    readonly checklist_total: number;
  }>(
    db,
    `SELECT id, folder_name, title, snippet, updated_at, locked, checklist_done, checklist_total
     FROM notes_index WHERE ${IS_SWITCHED_ON_SQL} ORDER BY updated_at DESC`,
  ).map((n) => ({
    id: n.id,
    folderName: n.folder_name,
    title: n.title,
    snippet: n.snippet,
    updatedAt: n.updated_at,
    updatedTime: formatSearchRecencyTime(n.updated_at, nowMs),
    locked: n.locked === 1,
    checklistDone: n.checklist_done,
    checklistTotal: n.checklist_total,
  }));
}

/** Lists reminders for the workspace snapshot, open ones first by due date. */
export function queryReminderSummaries(
  db: DatabaseSync,
  nowMs: number,
): Array<ReminderSummaryView> {
  const steps = queryReminderSteps(db);
  const summaries = sqlAll<{
    readonly id: string;
    readonly list_name: string;
    readonly title: string;
    readonly due_at: number | null;
    readonly is_all_day: number;
    readonly notes: string;
    readonly flagged: number;
    readonly completed: number;
    readonly completed_at: number | null;
    readonly tags_json: string;
    readonly section_name: string | null;
  }>(
    db,
    `SELECT id, list_name, title, notes, due_at, is_all_day, completed, completed_at, tags_json, section_name,
            coalesce((SELECT flagged_override FROM local_triage_intent
                      WHERE inbox_id = 'rem-' || reminders_index.id), flagged) AS flagged
     FROM reminders_index WHERE ${IS_SWITCHED_ON_SQL} ORDER BY id ASC`,
  ).map((r) => {
    const due = r.due_at === null ? undefined : { dueAt: r.due_at, isAllDay: r.is_all_day === 1 };
    return {
      id: r.id,
      listName: r.list_name,
      title: r.title,
      notes: r.notes,
      dueAt: due === undefined ? undefined : resolveDueTime(due),
      dueLabel: due === undefined ? undefined : formatDueLong(due, nowMs, r.completed === 1),
      isAllDay: r.is_all_day === 1,
      flagged: r.flagged === 1,
      completed: r.completed === 1,
      completedAt: r.completed_at ?? undefined,
      tags: parseJsonSafe<Array<string>>(r.tags_json, []),
      sectionName: r.section_name ?? undefined,
      steps: steps.get(r.id) ?? [],
    };
  });
  return summaries.sort(
    (a, b) =>
      Number(a.completed) - Number(b.completed) ||
      (a.dueAt ?? Number.MAX_SAFE_INTEGER) - (b.dueAt ?? Number.MAX_SAFE_INTEGER),
  );
}

/** Loads the complete untruncated body text for one unlocked Apple Note. */
export function queryNoteBody(
  db: DatabaseSync,
  noteId: string,
): { readonly id: string; readonly bodyText: string; readonly locked: boolean } | undefined {
  const row = sqlGet<{ readonly id: string; readonly body_text: string; readonly locked: number }>(
    db,
    `SELECT id, body_text, locked FROM notes_index WHERE id = ?`,
    noteId,
  );
  if (row === undefined) return undefined;
  return { id: row.id, bodyText: row.locked === 1 ? "" : row.body_text, locked: row.locked === 1 };
}

/** Searches full note title, folder, and unlocked body text ignoring case and accents. */
export function searchNoteIds(db: DatabaseSync, query: string): Array<string> {
  const needle = foldKeepingSymbols(query.trim());
  if (needle.length === 0) return [];
  const rows = sqlAll<{
    readonly id: string;
    readonly title: string;
    readonly folder_name: string;
    readonly body_text: string;
    readonly locked: number;
  }>(
    db,
    `SELECT id, title, folder_name, body_text, locked
     FROM notes_index WHERE ${IS_SWITCHED_ON_SQL} ORDER BY updated_at DESC`,
  );
  return rows
    .filter(
      (r) =>
        foldKeepingSymbols(r.title).includes(needle) ||
        foldKeepingSymbols(r.folder_name).includes(needle) ||
        (r.locked === 0 && foldKeepingSymbols(r.body_text).includes(needle)),
    )
    .map((r) => r.id);
}

/** Lists everyone an email address is known of, for suggestions while writing a mail. */
export function queryContacts(db: DatabaseSync): Array<ContactSuggestionView> {
  return sqlAll<{
    readonly subject_id: string;
    readonly display_name: string;
    readonly value_norm: string;
    readonly initials: string;
    readonly tint: string;
    readonly avatar_url: string | null;
    readonly source: string;
  }>(
    db,
    `SELECT subject_id, display_name, value_norm, initials, tint, avatar_url, source
     FROM identity_endpoints
     WHERE is_self = 0 AND ${IS_MAIL_ADDRESS_SQL} AND ${IS_SWITCHED_ON_SQL}
     GROUP BY value_norm
     ORDER BY display_name ASC`,
  ).map((c) => ({
    id: c.subject_id,
    name: c.display_name,
    email: c.value_norm,
    initials: c.initials,
    tint: c.tint as AvatarTint,
    avatarUrl: c.avatar_url ?? undefined,
    sourceLabel: c.source,
  }));
}

/** Lists what was last handed to the outbox. */
export function queryRecentOutbox(db: DatabaseSync): Array<OutboxEntryView> {
  return sqlAll<{
    readonly id: string;
    readonly kind: string;
    readonly account_address: string;
    readonly summary: string;
    readonly state: string;
    readonly created_at: number;
    readonly sends_at: number;
  }>(
    db,
    `SELECT id, kind, account_address, summary, state, created_at, ${SENDS_AT_SQL} AS sends_at
     FROM outbox ORDER BY created_at DESC LIMIT 20`,
  ).map((o) => ({
    id: o.id,
    kind: o.kind,
    accountAddress: o.account_address,
    summary: o.summary,
    state: o.state as OutboxEntryView["state"],
    createdAt: o.created_at,
    sendsAt: o.state === "pending_undo" ? o.sends_at : undefined,
  }));
}
