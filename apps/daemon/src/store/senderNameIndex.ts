// @effect-diagnostics nodeBuiltinImport:off
import { DatabaseSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import { sqlGet } from "./queryRows.ts";

const ROWS_PER_READ = 5000;

/**
 * Reads what the index needs, which takes longest after a start. The store is locked for others
 * only while the index is written, so that is kept short. Searches are answered in between.
 */
async function readIndexedColumns(db: DatabaseSync): Promise<void> {
  const readPart = db.prepare(`
    SELECT max(rowid) AS last,
           total(length(container_id || sender_subject_id || sender_name) + created_at + flags_mask)
    FROM (SELECT rowid, * FROM items WHERE rowid > ? ORDER BY rowid LIMIT ${String(ROWS_PER_READ)})`);
  let last: unknown = 0;
  while (typeof last === "number") {
    last = readPart.get(last)?.["last"];
    await NodeTimersPromises.setImmediate();
  }
}

/**
 * Makes the index that names a chat after who wrote in it without reading its messages. It only
 * saves time, so when making it fails, such as on a full disk, the next start tries again.
 */
export async function ensureSenderNameIndex(dbPath: string): Promise<void> {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(dbPath, { timeout: 2000 });
    if (sqlGet(db, `SELECT 1 FROM sqlite_master WHERE name = 'idx_items_senders'`)) return;
    db.exec("PRAGMA synchronous = FULL; PRAGMA temp_store = MEMORY;");
    await readIndexedColumns(db);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_items_senders
      ON items(container_id, sender_subject_id, created_at, sender_name, flags_mask)`);
  } catch (error) {
    process.stderr.write(`[airdustd] the index of chat names was not made: ${String(error)}\n`);
  } finally {
    db?.close();
  }
}
