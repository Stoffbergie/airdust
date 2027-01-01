import type { SourceConfigMap } from "@airdust/contracts";

import type { StoreDb } from "../../store/StoreDb.ts";
import {
  readFolderChoice,
  removeStoredRows,
  splitStoredIds,
} from "../accounts/store/storedFolders.ts";

export function isNoteFolderIncluded(
  folderName: string,
  cfg: SourceConfigMap["notes"],
  isFixture: boolean,
  folderKey?: string,
): boolean {
  const chosen = readFolderChoice(cfg.choices, folderKey, folderName);
  if (chosen !== undefined) return chosen;
  const lower = folderName.toLowerCase();
  if (lower.includes("personal") || lower.includes("private")) {
    return cfg.folders.personal;
  }
  if (!isFixture) return true;
  if (lower.includes("meeting")) {
    return cfg.folders.meetings;
  }
  return cfg.folders.work;
}

/** Removes stored notes whose folder is switched off. Says whether there were any. */
export function applyNoteSettings(
  store: StoreDb,
  { notes }: SourceConfigMap,
  isFixture: boolean,
): boolean {
  const { excluded } = splitStoredIds(store, {
    table: "notes_index",
    keyColumn: "folder_key",
    nameColumn: "folder_name",
    isIncluded: (name, key) => isNoteFolderIncluded(name, notes, isFixture, key),
  });
  removeStoredRows(store, "notes_index", excluded);
  return excluded.length > 0;
}
