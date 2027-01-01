import * as Schema from "effect/Schema";

// @effect-diagnostics globalDate:off
import { KeepRange } from "@airdust/contracts";

import { sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";

const SETTINGS_ID = "system:kept-data";
const RANGE_ID = "chat-range";
const KEEP_CHATS_ID = "keep-chats";
const KEEP_FILES_ID = "keep-files";

const MONTHS: Readonly<Record<KeepRange, number | undefined>> = {
  month: 1,
  quarter: 3,
  year: 12,
  everything: undefined,
};

const isKeepRange = Schema.is(KeepRange);

function readSetting(store: StoreDb, key: string): string | undefined {
  const row = sqlGet<{ readonly cursor_value: string }>(
    store.db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    SETTINGS_ID,
    key,
  );
  return row?.cursor_value;
}

function writeSetting(store: StoreDb, key: string, value: string): void {
  store.db
    .prepare(
      `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(account_id, container_id)
       DO UPDATE SET cursor_value = excluded.cursor_value, updated_at = excluded.updated_at`,
    )
    .run(SETTINGS_ID, key, value, Date.now());
  store.bumpRevision();
}

/** Reads how far back chats are kept. Everything stays until the person says otherwise. */
export function readKeepRange(store: StoreDb): KeepRange {
  const stored = readSetting(store, RANGE_ID);
  return isKeepRange(stored) ? stored : "everything";
}

/** Stores how far back chats are kept on this Mac. */
export function writeKeepRange(store: StoreDb, range: unknown): KeepRange {
  if (!isKeepRange(range)) throw new Error("Choose how far back to keep");
  writeSetting(store, RANGE_ID, range);
  return range;
}

/** Reads whether older chats and cached chat files are kept on this Mac. */
export function readKeptFlags(store: StoreDb): {
  readonly keepChats: boolean;
  readonly keepFiles: boolean;
} {
  return {
    keepChats: readSetting(store, KEEP_CHATS_ID) !== "0",
    keepFiles: readSetting(store, KEEP_FILES_ID) !== "0",
  };
}

/** Stores whether re-fetchable chat history beyond the latest screen is kept on this Mac. */
export function writeKeepChats(store: StoreDb, keep: boolean): boolean {
  writeSetting(store, KEEP_CHATS_ID, keep ? "1" : "0");
  return keep;
}

/** Stores whether re-fetchable cached chat files are kept on this Mac. */
export function writeKeepFiles(store: StoreDb, keep: boolean): boolean {
  writeSetting(store, KEEP_FILES_ID, keep ? "1" : "0");
  return keep;
}

/** The moment before which chats are not kept, or nothing when everything is. */
export function keepSinceMs(range: KeepRange, nowMs: number): number | undefined {
  const months = MONTHS[range];
  if (months === undefined) return undefined;
  const date = new Date(nowMs);
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() - months);
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, lastDay));
  return date.getTime();
}
