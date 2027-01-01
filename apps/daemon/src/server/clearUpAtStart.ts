import { listMacApps } from "../modules/appModules.ts";
import { type KeptFilesSource, tidyKeptFilesOnce } from "../modules/files/store/keptFiles.ts";

/** Deletes what earlier runs left in the data folder and nobody needs any more. */
export function clearUpAtStart(source: KeptFilesSource): void {
  for (const { clearUp } of listMacApps()) clearUp?.(source.store, source.dataDir);
  void tidyKeptFilesOnce(source);
}
