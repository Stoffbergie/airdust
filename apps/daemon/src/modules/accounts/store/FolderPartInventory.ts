// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { ChatSourceId, SourcePartView } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

import { parseJsonSafe, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { SWITCHED_OFF_CHATS_SQL } from "./SourceSwitches.ts";

export type FolderSource = "notes" | "reminders";

export interface StoredFolderPart {
  readonly id: string;
  readonly name: string;
  readonly count: number;
  readonly account?: string | undefined;
}

const foldersKey = (sourceId: FolderSource) => `folders:${sourceId}`;

/** Reads the remembered notes folders or reminder lists for Settings. */
function readFolderParts(db: DatabaseSync, sourceId: FolderSource): Array<StoredFolderPart> {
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

function isFolderSource(sourceId: string): sourceId is FolderSource {
  return sourceId === "notes" || sourceId === "reminders";
}

function listChannels(
  db: DatabaseSync,
  sourceId: ChatSourceId,
  isFixture: boolean,
): Array<SourcePartView> {
  const rows = sqlAll<{
    readonly id: string;
    readonly name: string;
    readonly workspace_name: string;
    readonly account_id: string;
    readonly account_label: string;
    readonly account_address: string;
    readonly is_included: number;
  }>(
    db,
    `SELECT c.id, c.name, c.workspace_name, c.account_id,
            a.label AS account_label, a.address AS account_address, c.is_included
     FROM containers c JOIN accounts a ON a.id = c.account_id
     WHERE c.source = ?1 AND c.kind = 'channel'
       AND (a.enabled = 1 OR NOT EXISTS (SELECT 1 FROM accounts WHERE source = ?1 AND enabled = 1))
       AND (?2 = 1 OR c.is_included = 1 OR c.id IN (${SWITCHED_OFF_CHATS_SQL}))
     ORDER BY c.workspace_name, a.address, c.name`,
    sourceId,
    isFixture ? 1 : 0,
  );
  const accountsByWorkspace = new Map<string, Set<string>>();
  for (const row of rows) {
    const seen = accountsByWorkspace.get(row.workspace_name) ?? new Set<string>();
    seen.add(row.account_id);
    accountsByWorkspace.set(row.workspace_name, seen);
  }
  const hasOneAccount = new Set(rows.map((row) => row.account_id)).size <= 1;
  const hasOneWorkspace = accountsByWorkspace.size <= 1;
  return rows.map((row) => {
    let note: string | undefined;
    if (!hasOneAccount || !hasOneWorkspace) {
      const sharesWorkspace = (accountsByWorkspace.get(row.workspace_name)?.size ?? 0) > 1;
      const accountTag = row.account_address || row.account_label;
      note =
        sharesWorkspace && accountTag !== "" && accountTag !== row.workspace_name
          ? `${row.workspace_name} · ${accountTag}`
          : row.workspace_name;
    }
    return { id: row.id, name: row.name, note, isOn: row.is_included === 1 };
  });
}

/** Lists the channels, folders or lists of a source, including those that are switched off. */
export function querySourceParts(
  db: DatabaseSync,
  sourceId: string,
  isFolderOn: (sourceId: FolderSource, name: string, key: string) => boolean,
  isFixture = false,
): Array<SourcePartView> {
  if (isChatSource(sourceId)) return listChannels(db, sourceId, isFixture);
  if (!isFolderSource(sourceId)) return [];
  const parts = readFolderParts(db, sourceId);
  const nameCounts = new Map<string, number>();
  const nameAccountCounts = new Map<string, number>();
  for (const part of parts) {
    nameCounts.set(part.name, (nameCounts.get(part.name) ?? 0) + 1);
    const pairKey = `${part.name}\0${part.account ?? ""}`;
    nameAccountCounts.set(pairKey, (nameAccountCounts.get(pairKey) ?? 0) + 1);
  }
  const seenPairRank = new Map<string, number>();
  return parts.map(({ id, name, count, account }) => {
    const isDuplicate = (nameCounts.get(name) ?? 0) > 1;
    const pairKey = `${name}\0${account ?? ""}`;
    const isSameAccountDup = (nameAccountCounts.get(pairKey) ?? 0) > 1;
    const rank = (seenPairRank.get(pairKey) ?? 0) + 1;
    seenPairRank.set(pairKey, rank);
    const countText = count.toLocaleString("en-US");
    let disambiguator = account ?? `Account ${String(rank)}`;
    if (isSameAccountDup && account !== undefined) {
      disambiguator = `${account} #${String(rank)}`;
    }
    return {
      id,
      name,
      note: isDuplicate ? `${disambiguator} · ${countText}` : countText,
      isOn: isFolderOn(sourceId, name, id),
    };
  });
}
