import type { SourceConfigMap } from "@airdust/contracts";

import type { StoreDb } from "../../store/StoreDb.ts";
import { querySourceConfigs } from "../agents/store/drafts/AgentDraftQueries.ts";
import type { AppFolder, MacAppId } from "../appModule.ts";
import { getMacApp, listMacApps } from "../appModules.ts";

/** Whether a folder of an app is switched on. */
export function isFolderIncluded(
  appId: MacAppId,
  folder: AppFolder,
  { configs, isFixture }: { readonly configs: SourceConfigMap; readonly isFixture: boolean },
): boolean {
  return getMacApp(appId).folders?.isIncluded(folder, configs, isFixture) === true;
}

/**
 * Hides what is stored of folders that are switched off. Works without the stores of the apps, so a
 * setting also applies while they cannot be read.
 */
export function applyFolderSettings(store: StoreDb, isFixture = false): void {
  const configs = querySourceConfigs(store.db);
  store.transaction(() => {
    const changes = listMacApps().map(({ folders }) =>
      folders?.applySettings(store, configs, isFixture),
    );
    if (changes.includes(true)) store.bumpRevision();
  });
}
