import type { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  ContactSuggestionView,
  NoteBlock,
  NoteDocument,
  NoteSummaryView,
  OutboxEntryView,
  ReminderSummaryView,
} from "@airdust/contracts";
import { boundIndent } from "@airdust/shared/noteText";

import { KNOWN_SENDS_AT_SQL } from "../outbox/sendGrace.ts";
import { formatChatActivityTime } from "./chatTimeLabels.ts";
import { OWN_NOTES_ACCOUNT_ID, readOwnNote } from "./OwnNotes.ts";
import { filterByIds, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import { formatDueLong, resolveDueTime } from "./reminderDue.ts";
import { queryReminderSteps } from "./ReminderExtras.ts";
import type { TrackedList } from "./trackedList.ts";

/** Whether the account of a note, a reminder or a contact is switched on. */
export const IS_SWITCHED_ON_SQL = `account_id IN (SELECT id FROM accounts WHERE enabled = 1)`;
const TEAMS_ID_WITH_AT_PATTERN = "[0-9]*:*@*";
const IS_MAIL_ADDRESS_SQL = `value_norm LIKE '%@%' AND source <> 'whatsapp'
  AND value_norm NOT GLOB '${TEAMS_ID_WITH_AT_PATTERN}'`;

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
    readonly account_id: string;
    readonly flagged_at: number | null;
    readonly parent_id: string | null;
    readonly page_order: number | null;
  }>(
    db,
    `SELECT n.id, n.folder_name, n.title, n.snippet, n.updated_at, n.locked, n.checklist_done,
            n.checklist_total, n.account_id, f.flagged_at, page.parent_id,
            CASE WHEN page.id IS NOT NULL
              THEN row_number() OVER (
                PARTITION BY page.id IS NULL
                ORDER BY page.position, page.created_at DESC, page.rowid DESC) END AS page_order
     FROM notes_index n LEFT JOIN flagged_notes f ON f.note_id = n.id
       LEFT JOIN own_notes page ON page.id = n.id
     WHERE n.${IS_SWITCHED_ON_SQL} ORDER BY n.updated_at DESC`,
  ).map((n) => ({
    id: n.id,
    folderName: n.folder_name,
    title: n.title,
    snippet: n.snippet,
    updatedAt: n.updated_at,
    updatedTime: formatChatActivityTime(n.updated_at, { nowMs, useUtc: false }),
    locked: n.locked === 1,
    checklistDone: n.checklist_done,
    checklistTotal: n.checklist_total,
    isFlagged: n.flagged_at !== null,
    isOwn: n.account_id === OWN_NOTES_ACCOUNT_ID,
    parentId: n.parent_id ?? undefined,
    order: n.page_order ?? undefined,
  }));
}

const REMINDER_INBOX_PREFIX = "rem-";

/** Lists reminders for the workspace snapshot, open ones first by due date, or only some of them. */
function queryReminderSummaries(
  db: DatabaseSync,
  nowMs: number,
  ids?: ReadonlyArray<string>,
): Array<ReminderSummaryView> {
  const filter = filterByIds("id", ids);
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
     FROM reminders_index WHERE ${IS_SWITCHED_ON_SQL} AND is_included = 1 ${filter.sql}
     ORDER BY id ASC`,
    ...filter.params,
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

/** Tells how to read the reminders, all of them or only those of which the flag changed. */
export function trackReminders(
  db: DatabaseSync,
  nowMs: number,
): TrackedList<ReminderSummaryView, ReadonlyArray<ReminderSummaryView>> {
  return {
    tables: ["local_triage_intent"],
    findTouched: ({ local_triage_intent: triage }) =>
      (triage?.ids ?? [])
        .filter((id) => id.startsWith(REMINDER_INBOX_PREFIX))
        .map((id) => id.slice(REMINDER_INBOX_PREFIX.length)),
    readRows: (ids) => queryReminderSummaries(db, nowMs, ids),
    readPlace: ({ completed, dueAt }) => `${String(completed)} ${String(dueAt)}`,
    show: (reminders) => reminders,
  };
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

/**
 * Loads the lines of a note made in Airdust or of an unlocked Apple note, or only its plain text
 * while Notes has not provided the lines.
 */
export function queryNoteDocument(db: DatabaseSync, noteId: string): NoteDocument | undefined {
  const row = sqlGet<{
    readonly title: string;
    readonly body_text: string;
    readonly blocks_json: string;
  }>(
    db,
    `SELECT title, body_text, blocks_json FROM notes_index
     WHERE id = ? AND locked = 0 AND ${IS_SWITCHED_ON_SQL}`,
    noteId,
  );
  if (row === undefined) return undefined;
  const ownNote = readOwnNote(db, noteId);
  if (ownNote !== undefined) return ownNote;
  const { title } = row;
  if (row.blocks_json !== "") {
    const stored = parseJsonSafe<Array<NoteBlock>>(row.blocks_json, []);
    const blocks = stored.map((block) =>
      block.indent === undefined ? block : { ...block, indent: boundIndent(block.indent) },
    );
    return { id: noteId, title, blocks };
  }
  const lines = row.body_text === "" ? [] : row.body_text.split("\n");
  const blocks = lines.map((text, index): NoteBlock => ({
    id: String(index),
    kind: "text",
    spans: [{ text }],
  }));
  return { id: noteId, title, blocks, isMissing: true };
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
    readonly sends_at: number | null;
  }>(
    db,
    `SELECT id, kind, account_address, summary, state, created_at, ${KNOWN_SENDS_AT_SQL} AS sends_at
     FROM outbox ORDER BY created_at DESC LIMIT 20`,
  ).map((o) => ({
    id: o.id,
    kind: o.kind,
    accountAddress: o.account_address,
    summary: o.summary,
    state: o.state as OutboxEntryView["state"],
    createdAt: o.created_at,
    sendsAt: o.sends_at ?? undefined,
  }));
}
