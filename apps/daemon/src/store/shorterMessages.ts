// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import { CHAT_SOURCES_SQL } from "../modules/chat/store/chatSourcesSql.ts";
import {
  decodeMessageBody,
  encodeMessageBody,
  type MessageBody,
} from "../modules/chat/store/messages/storedMessageBody.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";

const MIGRATION_KEY = "shorter_messages_v1";
const FINISHED = "finished";
const MESSAGES_PER_STEP = 100;
const REST_MS = 50;
/** The copy, the shorter store beside the old one, and what is written meanwhile. */
const ROOM_NEEDED_PER_BYTE = 3;
const COPY_KEPT_MS = 14 * 86_400_000;
const PAGES_AT_ONCE = 1_000_000;

interface StoredBodyRow {
  readonly rowid: number;
  readonly snippet: string;
  readonly codec: number;
  readonly body: Uint8Array;
}

function readProgress(db: DatabaseSync): string | undefined {
  return sqlGet<{ readonly cursor_value: string }>(
    db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = '_migration' AND container_id = ?`,
    MIGRATION_KEY,
  )?.cursor_value;
}

function noteProgress(db: DatabaseSync, progress: string): void {
  db.prepare(
    `INSERT OR REPLACE INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
     VALUES ('_migration', ?, ?, ?)`,
  ).run(MIGRATION_KEY, progress, Date.now());
}

/** Whether every chat message is stored without what its row holds already. */
function areMessagesShorter(db: DatabaseSync): boolean {
  return readProgress(db) === FINISHED;
}

function copyPathOf(dbPath: string): string {
  return `${dbPath}.before-shorter-messages`;
}

function removeOldCopy(dbPath: string): void {
  const path = copyPathOf(dbPath);
  const madeAtMs = NodeFS.statSync(path, { throwIfNoEntry: false })?.mtimeMs;
  if (madeAtMs !== undefined && Date.now() - madeAtMs > COPY_KEPT_MS) NodeFS.rmSync(path);
}

/** Keeps the whole store as it was, which every version since the first can open. */
async function keepCopy(db: DatabaseSync, dbPath: string): Promise<void> {
  const path = copyPathOf(dbPath);
  if (NodeFS.existsSync(path)) return;
  const unfinishedPath = `${path}.tmp`;
  NodeFS.rmSync(unfinishedPath, { force: true });
  NodeFS.writeFileSync(unfinishedPath, "", { mode: 0o600 });
  await backup(db, unfinishedPath, { rate: PAGES_AT_ONCE });
  NodeFS.renameSync(unfinishedPath, path);
}

function hasRoom(dbPath: string): boolean {
  const { bavail, bsize } = NodeFS.statfsSync(NodePath.dirname(dbPath));
  return bavail * bsize > ROOM_NEEDED_PER_BYTE * NodeFS.statSync(dbPath).size;
}

/** Stores the next messages shorter and notes how far it came, both or neither. */
function shortenNextMessages(db: DatabaseSync): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    const rows = sqlAll<StoredBodyRow>(
      db,
      `SELECT i.rowid, i.snippet, b.rich_codec AS codec, b.rich_ir_blob AS body
       FROM items i JOIN item_blobs b ON b.item_rowid = i.rowid
       WHERE i.rowid > ? AND i.source IN (${CHAT_SOURCES_SQL}) ORDER BY i.rowid LIMIT ?`,
      Number(readProgress(db) ?? 0),
      MESSAGES_PER_STEP,
    );
    const shortenBody = db.prepare(
      `UPDATE item_blobs SET rich_codec = ?, rich_ir_blob = ?, raw_hash = '' WHERE item_rowid = ?`,
    );
    const dropSecondId = db.prepare(`UPDATE items SET global_key = '' WHERE rowid = ?`);
    for (const { rowid, snippet, codec, body } of rows) {
      const message = decodeMessageBody(codec, body, snippet) as MessageBody;
      const shorter = encodeMessageBody(message, snippet);
      shortenBody.run(shorter.codec, shorter.bytes, rowid);
      dropSecondId.run(rowid);
    }
    noteProgress(db, String(rows.at(-1)?.rowid ?? FINISHED));
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/**
 * Stores the chat messages of earlier versions without what their rows hold already, a few at a
 * time, so that nobody waits for it. When it stops halfway, the next start goes on from there.
 */
export async function shortenStoredMessages(dbPath: string): Promise<void> {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(dbPath, { timeout: 2000 });
    if (areMessagesShorter(db)) {
      removeOldCopy(dbPath);
      return;
    }
    if (!hasRoom(dbPath)) return;
    db.exec("PRAGMA synchronous = FULL;");
    await keepCopy(db, dbPath);
    while (!areMessagesShorter(db)) {
      shortenNextMessages(db);
      await NodeTimersPromises.setTimeout(REST_MS);
    }
  } catch (error) {
    process.stderr.write(`[airdustd] the messages are not shorter yet: ${String(error)}\n`);
  } finally {
    db?.close();
  }
}

/** Gives the space that came free back to the Mac, which needs the store for itself once. */
export function returnSpaceOfShorterMessages(db: DatabaseSync): void {
  const keepsFreeSpace = sqlGet<{ readonly auto_vacuum: number }>(db, `PRAGMA auto_vacuum`);
  if (keepsFreeSpace?.auto_vacuum !== 0 || !areMessagesShorter(db)) return;
  try {
    db.exec("PRAGMA temp_store = FILE; PRAGMA auto_vacuum = INCREMENTAL; VACUUM;");
  } catch (error) {
    process.stderr.write(`[airdustd] the store is not smaller yet: ${String(error)}\n`);
  } finally {
    db.exec("PRAGMA temp_store = MEMORY");
  }
}
