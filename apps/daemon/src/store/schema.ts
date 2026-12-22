import type { DatabaseSync } from "node:sqlite";

import { toPartitionTableName } from "@airdust/shared/accountKey";

import { CORE_ENTITY_SCHEMA_SQL } from "./schemaCore.ts";
import { DOMAIN_SCHEMA_SQL } from "./schemaDomain.ts";

const LOCAL_DRAFT_MIGRATION_SQL = `
UPDATE drafts
SET agent_id = 'local-user', agent_name = 'You', agent_client = 'Airdust'
WHERE inbox_id LIKE 'draft-local-%' AND agent_id = 'inbox-assistant';
UPDATE inbox_items
SET agent_client = 'Airdust'
WHERE id LIKE 'draft-local-%' AND agent_client = 'Claude Desktop';
`;

/** Full single-file WAL `store.sqlite` DDL (`synchronous = FULL`). */
export const CORE_SCHEMA_SQL = `${CORE_ENTITY_SCHEMA_SQL}\n${DOMAIN_SCHEMA_SQL}\n${LOCAL_DRAFT_MIGRATION_SQL}`;

const ADDED_COLUMNS = [
  { table: "activity_log", column: "target_account_id", type: "TEXT" },
  { table: "calendar_events", column: "can_edit", type: "INTEGER NOT NULL DEFAULT 1" },
  { table: "calendar_events", column: "is_recurring", type: "INTEGER NOT NULL DEFAULT 0" },
  { table: "local_calendar_overrides", column: "provider_base", type: "TEXT" },
] as const;

/** Adds columns introduced after a table first shipped, so stores from older versions keep working. */
export function ensureAddedColumns(db: DatabaseSync): void {
  for (const { table, column, type } of ADDED_COLUMNS) {
    const exists = db
      .prepare(`SELECT 1 FROM pragma_table_info(?) WHERE name = ?`)
      .get(table, column);
    if (exists === undefined) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

/** Ensures isolated per-account `detail=full` FTS5 and trigram partitions exist for `seq`. */
export function ensureAccountPartitions(db: DatabaseSync, seq: number): void {
  const bodyTable = toPartitionTableName("body", seq);
  const headTable = toPartitionTableName("head", seq);
  const entTable = toPartitionTableName("ent", seq);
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
    CREATE VIRTUAL TABLE IF NOT EXISTS ${entTable} USING fts5(
      label, sub, kind UNINDEXED, target_section UNINDEXED, target_id UNINDEXED,
      tokenize='trigram'
    );
  `);
}
