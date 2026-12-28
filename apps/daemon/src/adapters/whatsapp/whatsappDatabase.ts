// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import { DatabaseSync } from "node:sqlite";
import * as NodeURL from "node:url";

/** One of WhatsApp's databases, open for reading. */
export type WhatsAppDb = DatabaseSync;

const BUSY_TIMEOUT_MS = 2000;
/** SQLite writes a change to the file first, and lets others see it a moment later. */
const SETTLED_AFTER_MS = 1000;

/** WhatsApp counts seconds from 2001, as Apple's own databases do. */
const APPLE_EPOCH_MS = Date.UTC(2001, 0, 1);

/** Turns a date column into milliseconds. An empty one is zero. */
export function toEpochMs(appleSeconds: number | null): number {
  return appleSeconds === null || appleSeconds === 0
    ? 0
    : APPLE_EPOCH_MS + Math.floor(appleSeconds * 1000);
}

/** Turns milliseconds into what a date column holds. */
export function toAppleSeconds(epochMs: number): number {
  return (epochMs - APPLE_EPOCH_MS) / 1000;
}

function describeFile(path: string): string {
  const stat = NodeFS.statSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return "none";
  const nowMs = Date.now();
  const isSettled = Math.abs(nowMs - stat.mtimeMs) > SETTLED_AFTER_MS;
  return [stat.ino, stat.size, stat.mtimeMs, ...(isSettled ? [] : [nowMs])].join(":");
}

/**
 * Changes whenever WhatsApp wrote to a database. What is read right after that may lack the change,
 * so the stamp is another one each time until a moment later.
 */
export function readDatabaseStamp(path: string): string {
  return `${describeFile(path)} ${describeFile(`${path}-wal`)}`;
}

/**
 * Picks how to look at a database WhatsApp may be writing to. The small file SQLite shares with
 * others is only read too, where it would be created or written to otherwise. Without a file of
 * changes beside it nobody has the database open, so it is read as a file that stands still.
 */
function buildAddress(path: string): string {
  const address = NodeURL.pathToFileURL(path);
  if (NodeFS.existsSync(`${path}-wal`)) {
    address.searchParams.set("mode", "ro");
    address.searchParams.set("readonly_shm", "1");
  } else {
    address.searchParams.set("immutable", "1");
  }
  return address.href;
}

/** Reads from one of WhatsApp's databases at a single moment. Changes nothing and lets go at once. */
export function readWhatsAppDatabase<T>(path: string, read: (db: WhatsAppDb) => T): T {
  const db = new DatabaseSync(buildAddress(path), { readOnly: true, timeout: BUSY_TIMEOUT_MS });
  try {
    db.exec("PRAGMA query_only = 1; BEGIN");
    return read(db);
  } finally {
    db.close();
  }
}
