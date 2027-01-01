import type { DatabaseSync } from "node:sqlite";

import { toPartitionTableName } from "@airdust/shared/accounts/accountKey";

import { IS_VOICE_MESSAGE_SQL } from "../modules/chat/messages/chatFileNames.ts";
import {
  noteOlderChats,
  queueDeletedQuotes,
  threadStoredQuotes,
  threadStoredWhatsAppQuotes,
} from "../modules/chat/store/messages/quotedThreads.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import { CALENDAR_SCHEMA_SQL } from "./schemaCalendar.ts";
import { CORE_ENTITY_SCHEMA_SQL, TEMPORARY_SCHEMA_SQL } from "./schemaCore.ts";
import { DOMAIN_SCHEMA_SQL } from "./schemaDomain.ts";
import { returnSpaceOfShorterMessages } from "./shorterMessages.ts";

const LOCAL_DRAFT_MIGRATION_SQL = `
UPDATE drafts
SET agent_id = 'local-user', agent_name = 'You', agent_client = 'Airdust'
WHERE inbox_id LIKE 'draft-local-%' AND agent_id = 'inbox-assistant';
UPDATE inbox_items
SET agent_client = 'Airdust'
WHERE id LIKE 'draft-local-%' AND agent_client = 'Claude Desktop';
`;

/**
 * A draft waits for approval, or its mail can go out or may have, never both. Stores written by
 * 0.2.2 can hold both.
 */
const APPROVED_DRAFT_MIGRATION_SQL = `
UPDATE drafts SET state = 'approved'
WHERE state = 'pending_review' AND inbox_id IN (
  SELECT json_extract(payload_json, '$.inboxId') FROM outbox
  WHERE kind = 'agent_draft_approve' AND state NOT IN ('staged_no_send', 'failed', 'cancelled'));
UPDATE outbox SET state = 'cancelled'
WHERE kind = 'agent_draft_approve' AND state IN ('staged_no_send', 'failed') AND json_extract(payload_json, '$.inboxId') IN (
  SELECT inbox_id FROM drafts WHERE state = 'pending_review');
`;

/** 0.2.2 called every Teams account "Teams". Names each after its company, as new ones are. */
const TEAMS_LABEL_MIGRATION_SQL = `
UPDATE accounts SET label = (
  SELECT upper(substr(domain, 1, 1)) || substr(domain, 2, instr(domain, '.') - 2)
  FROM (SELECT substr(accounts.address, instr(accounts.address, '@') + 1) AS domain))
WHERE source = 'teams' AND label = 'Teams' AND address LIKE '%@%.%';
`;

/** Up to 0.3.0 the inbox called a voice message by its file name. */
const VOICE_MESSAGE_LABEL_MIGRATION_SQL = `
UPDATE inbox_items SET snippet = 'Voice message'
WHERE snippet GLOB 'Voice message.*' AND EXISTS (
  SELECT 1 FROM attachments
  WHERE item_id = inbox_items.target_id AND filename = inbox_items.snippet AND ${IS_VOICE_MESSAGE_SQL});
`;

const LEGACY_START_MODE_MIGRATION_SQL = `
INSERT INTO source_settings(id, config_json, updated_at)
SELECT 'default',
       '{"mail":{"startMode":"zero"},"teams":{"startMode":"zero"},"slack":{"startMode":"zero"}}',
       CAST(unixepoch('now') * 1000 AS INTEGER)
WHERE NOT EXISTS (SELECT 1 FROM source_settings WHERE id = 'default')
  AND (
    EXISTS (SELECT 1 FROM accounts WHERE source IN ('mail', 'teams', 'slack'))
    OR EXISTS (SELECT 1 FROM sync_cursors WHERE account_id = 'mail:config' AND container_id = 'start_cutoff')
    OR EXISTS (SELECT 1 FROM source_settings WHERE id LIKE 'chat_zero_watermark:%')
  );
INSERT INTO source_settings(id, config_json, updated_at)
SELECT 'default',
       '{"mail":{"startMode":"unread"},"teams":{"startMode":"unread"},"slack":{"startMode":"unread"}}',
       CAST(unixepoch('now') * 1000 AS INTEGER)
WHERE NOT EXISTS (SELECT 1 FROM source_settings WHERE id = 'default');
`;

const CORE_SCHEMA_SQL = `${CORE_ENTITY_SCHEMA_SQL}\n${CALENDAR_SCHEMA_SQL}\n${DOMAIN_SCHEMA_SQL}\n${LOCAL_DRAFT_MIGRATION_SQL}\n${APPROVED_DRAFT_MIGRATION_SQL}\n${TEAMS_LABEL_MIGRATION_SQL}\n${VOICE_MESSAGE_LABEL_MIGRATION_SQL}\n${LEGACY_START_MODE_MIGRATION_SQL}`;

const ADDED_COLUMNS = [
  { table: "activity_log", column: "target_account_id", type: "TEXT" },
  { table: "activity_log", column: "title", type: "TEXT" },
  { table: "calendar_events", column: "alert_at", type: "INTEGER" },
  { table: "connections", column: "icon_json", type: "TEXT" },
  { table: "connections", column: "suggested_icon_json", type: "TEXT" },
  { table: "calendar_events", column: "can_edit", type: "INTEGER NOT NULL DEFAULT 1" },
  { table: "calendar_events", column: "is_cancelled", type: "INTEGER NOT NULL DEFAULT 0" },
  { table: "calendar_events", column: "is_free", type: "INTEGER NOT NULL DEFAULT 0" },
  { table: "calendar_events", column: "changed_at", type: "INTEGER" },
  { table: "calendar_events", column: "is_recurring", type: "INTEGER NOT NULL DEFAULT 0" },
  { table: "calendar_events", column: "repeats", type: "TEXT" },
  { table: "drafts", column: "agent_edits", type: "INTEGER NOT NULL DEFAULT 0" },
  { table: "drafts", column: "agent_session", type: "TEXT" },
  { table: "drafts", column: "closing_written_json", type: "TEXT" },
  { table: "drafts", column: "done_feedback", type: "TEXT" },
  { table: "drafts", column: "event_json", type: "TEXT" },
  { table: "drafts", column: "feedback", type: "TEXT" },
  { table: "drafts", column: "heard", type: "TEXT" },
  { table: "drafts", column: "is_text_changed_here", type: "INTEGER NOT NULL DEFAULT 1" },
  { table: "drafts", column: "reply_json", type: "TEXT" },
  { table: "drafts", column: "with_signature", type: "INTEGER" },
  { table: "items", column: "answers_item_id", type: "TEXT" },
  { table: "local_calendar_overrides", column: "provider_base", type: "TEXT" },
  { table: "local_triage_intent", column: "seen_arrived_at", type: "INTEGER" },
  { table: "local_triage_intent", column: "seen_due_at", type: "INTEGER" },
  { table: "local_triage_intent", column: "woke_at", type: "INTEGER" },
  { table: "local_triage_intent", column: "is_flag_kept", type: "INTEGER NOT NULL DEFAULT 0" },
  { table: "local_triage_intent", column: "settled_at", type: "INTEGER" },
  { table: "mail_writeback", column: "folder_json", type: "TEXT" },
  { table: "notes_index", column: "blocks_json", type: "TEXT NOT NULL DEFAULT ''" },
  { table: "outbox", column: "send_at", type: "INTEGER" },
  { table: "own_notes", column: "save_id", type: "TEXT" },
  { table: "own_notes", column: "parent_id", type: "TEXT" },
  { table: "own_notes", column: "position", type: "INTEGER" },
  { table: "reminders_index", column: "is_all_day", type: "INTEGER NOT NULL DEFAULT 0" },
  { table: "reminders_index", column: "notes", type: "TEXT NOT NULL DEFAULT ''" },
  { table: "reminders_index", column: "completed_at", type: "INTEGER" },
  { table: "reminders_index", column: "is_included", type: "INTEGER NOT NULL DEFAULT 1" },
  { table: "reminders_index", column: "created_at", type: "INTEGER NOT NULL DEFAULT 0" },
] as const;

/** Indexes that need an added column, or that only a few messages are in. */
const ADDED_INDEXES_SQL = `
CREATE INDEX IF NOT EXISTS idx_items_replies ON items(container_id, created_at, flags_mask)
  WHERE answers_item_id IS NOT NULL OR parent_item_id IS NOT NULL;
`;

/** Adds columns introduced after a table first shipped, so stores from older versions keep working. */
function ensureAddedColumns(db: DatabaseSync): void {
  for (const { table, column, type } of ADDED_COLUMNS) {
    const exists = db
      .prepare(`SELECT 1 FROM pragma_table_info(?) WHERE name = ?`)
      .get(table, column);
    if (exists === undefined) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

const SEARCH_REINDEX_MIGRATION_SQL = `
BEGIN;
CREATE TABLE search_reindex_queue (item_rowid INTEGER PRIMARY KEY);
INSERT INTO search_reindex_queue
  SELECT rowid FROM items WHERE source NOT IN ('notes', 'reminders') AND rowid BETWEEN 0 AND ${Number.MAX_SAFE_INTEGER};
COMMIT;
`;

/** Drops the attachment name indexes of older versions, which nothing reads or cleans up any more. */
function dropOldAttachmentIndexes(db: DatabaseSync): void {
  const tables = sqlAll<{ readonly name: string }>(
    db,
    `SELECT name FROM sqlite_master
     WHERE name GLOB 'fts_ent_[0-9]*' AND sql LIKE 'CREATE VIRTUAL TABLE%'`,
  );
  for (const { name } of tables) db.exec(`DROP TABLE ${name}`);
}

const BOT_ICON_MIGRATION_KEY = "teams_bot_icons_v1";

/**
 * Older builds rejected Teams `28:` bot MRIs when fetching pictures and cached `picture_id = NULL`.
 * Runs once per database so bots immediately re-fetch their real icons after upgrade.
 */
function resetNegativeBotPictureCache(db: DatabaseSync): void {
  const done = sqlGet(
    db,
    `SELECT 1 FROM sync_cursors WHERE account_id = '_migration' AND container_id = ?`,
    BOT_ICON_MIGRATION_KEY,
  );
  if (done !== undefined) return;
  db.exec(`
    DELETE FROM person_pictures WHERE person_key LIKE '28:%' AND picture_id IS NULL;
    UPDATE identity_endpoints SET presence = 'unknown'
    WHERE lower(value_norm) LIKE '28:%' AND presence != 'unknown';
  `);
  db.prepare(
    `INSERT OR IGNORE INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
     VALUES ('_migration', ?, '1', 0)`,
  ).run(BOT_ICON_MIGRATION_KEY);
}

/**
 * Creates missing tables and columns, drops indexes that are no longer used, and queues items
 * indexed by older versions for a search rebuild.
 */
export function applyStoreSchema(db: DatabaseSync): void {
  db.exec(CORE_SCHEMA_SQL);
  ensureAddedColumns(db);
  db.exec(ADDED_INDEXES_SQL);
  dropOldAttachmentIndexes(db);
  resetNegativeBotPictureCache(db);
  const queue = sqlGet(db, `SELECT 1 FROM sqlite_master WHERE name = 'search_reindex_queue'`);
  if (queue === undefined) db.exec(SEARCH_REINDEX_MIGRATION_SQL);
  threadStoredQuotes(db);
  threadStoredWhatsAppQuotes(db);
  queueDeletedQuotes(db);
  noteOlderChats(db);
  returnSpaceOfShorterMessages(db);
  db.exec(TEMPORARY_SCHEMA_SQL);
}

/** Ensures isolated per-account `detail=full` FTS5 partitions exist for `seq`. */
export function ensureAccountPartitions(db: DatabaseSync, seq: number): void {
  const bodyTable = toPartitionTableName("body", seq);
  const headTable = toPartitionTableName("head", seq);
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS ${bodyTable} USING fts5(
      subject, sender, body,
      content='', contentless_delete=1, detail=full,
      tokenize='unicode61 remove_diacritics 2', prefix='3'
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS ${headTable} USING fts5(
      subject, sender,
      content='', contentless_delete=1, detail=full,
      tokenize='unicode61 remove_diacritics 2', prefix='2 3'
    );
  `);
}

export function dropAccountPartitions(db: DatabaseSync, seq: number): void {
  for (const kind of ["body", "head"] as const) {
    db.exec(`DROP TABLE IF EXISTS ${toPartitionTableName(kind, seq)}`);
  }
}
