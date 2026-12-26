// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

export type FolderSource = "notes" | "reminders";

export interface StoredFolderPart {
  readonly id: string;
  readonly name: string;
  readonly count: number;
  readonly account?: string | undefined;
}

const foldersKey = (sourceId: FolderSource) => `folders:${sourceId}`;

/** Reads the remembered notes folders or reminder lists for Settings. */
export function readFolderParts(db: DatabaseSync, sourceId: FolderSource): Array<StoredFolderPart> {
  const row = sqlGet<{ readonly config_json: string }>(
    db,
    `SELECT config_json FROM source_settings WHERE id = ?`,
    foldersKey(sourceId),
  );
  const parsed = parseJsonSafe<unknown>(row?.config_json, []);
  if (Array.isArray(parsed)) {
    return parsed.filter(
      (entry): entry is StoredFolderPart =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as StoredFolderPart).id === "string" &&
        typeof (entry as StoredFolderPart).name === "string" &&
        typeof (entry as StoredFolderPart).count === "number",
    );
  }
  if (typeof parsed !== "object" || parsed === null) return [];
  return Object.entries(parsed as Record<string, unknown>)
    .filter((entry): entry is [string, number] => typeof entry[1] === "number")
    .map(([name, count]) => ({ id: name, name, count }));
}

function writeFolderParts(
  store: StoreDb,
  sourceId: FolderSource,
  parts: ReadonlyArray<StoredFolderPart>,
): void {
  const sorted = [...parts].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  const next = JSON.stringify(sorted);
  if (next === JSON.stringify(readFolderParts(store.db, sourceId))) return;
  store.db
    .prepare(
      `INSERT INTO source_settings(id, config_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`,
    )
    .run(foldersKey(sourceId), next, Date.now());
  store.bumpRevision();
}

/** Remembers every notes folder on this Mac, so empty or switched-off ones still show in Settings. */
export function rememberNoteFolders(
  store: StoreDb,
  notes: ReadonlyArray<{ readonly folderKey: string; readonly folderName: string }>,
  folders: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly accountName?: string | undefined;
  }> = [],
): void {
  const byKey = new Map<string, { name: string; count: number; account?: string | undefined }>();
  for (const folder of folders) {
    byKey.set(folder.key, { name: folder.name, count: 0, account: folder.accountName });
  }
  for (const { folderKey, folderName } of notes) {
    const existing = byKey.get(folderKey);
    byKey.set(folderKey, {
      name: existing?.name ?? folderName,
      count: (existing?.count ?? 0) + 1,
      account: existing?.account,
    });
  }
  writeFolderParts(
    store,
    "notes",
    [...byKey.entries()].map(([id, info]) => ({
      id,
      name: info.name,
      count: info.count,
      ...(info.account !== undefined ? { account: info.account } : {}),
    })),
  );
}

/** Remembers every list of reminders on this Mac, with how many are still to do. */
export function rememberReminderLists(
  store: StoreDb,
  reminders: ReadonlyArray<{
    readonly listKey: string;
    readonly listName: string;
    readonly completed: boolean;
  }>,
  options: {
    readonly lists?: ReadonlyArray<{
      readonly key: string;
      readonly name: string;
      readonly accountName?: string | undefined;
    }>;
    readonly readListKeys?: ReadonlySet<string>;
    readonly partial?: boolean;
  } = {},
): void {
  const byKey = new Map<string, { name: string; count: number; account?: string | undefined }>();
  if (options.partial === true) {
    for (const part of readFolderParts(store.db, "reminders")) {
      if (options.readListKeys?.has(part.id) !== true) {
        byKey.set(part.id, { name: part.name, count: part.count, account: part.account });
      }
    }
  }
  for (const list of options.lists ?? []) {
    byKey.set(list.key, { name: list.name, count: 0, account: list.accountName });
  }
  for (const { listKey, listName, completed } of reminders) {
    const existing = byKey.get(listKey);
    byKey.set(listKey, {
      name: existing?.name ?? listName,
      count: (existing?.count ?? 0) + (completed ? 0 : 1),
      account: existing?.account,
    });
  }
  writeFolderParts(
    store,
    "reminders",
    [...byKey.entries()].map(([id, info]) => ({
      id,
      name: info.name,
      count: info.count,
      ...(info.account !== undefined ? { account: info.account } : {}),
    })),
  );
}

/** Counts enabled notes folders or reminder lists, including empty ones, if stored. */
export function countEnabledFolderParts(
  db: DatabaseSync,
  sourceId: FolderSource,
  isFolderOn: (sourceId: FolderSource, name: string, key: string) => boolean,
): number | undefined {
  const parts = readFolderParts(db, sourceId);
  if (parts.length === 0) return undefined;
  return parts.filter(({ id, name }) => isFolderOn(sourceId, name, id)).length;
}
