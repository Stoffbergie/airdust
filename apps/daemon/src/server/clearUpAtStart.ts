import { listMacApps } from "../modules/appModules.ts";
import { bringInGroupsOnce } from "../modules/chat/sync/groupsComeIn.ts";
import { type KeptFilesSource, tidyKeptFilesOnce } from "../modules/files/store/keptFiles.ts";

/**
 * Deletes what earlier runs left in the data folder and nobody needs any more, and brings chats
 * that an older version stored up to date.
 */
export function clearUpAtStart(source: KeptFilesSource): void {
  for (const { clearUp } of listMacApps()) clearUp?.(source.store, source.dataDir);
  bringInGroupsOnce(source.store);
  void tidyKeptFilesOnce(source);
}
