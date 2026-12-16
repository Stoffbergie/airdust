// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import { wakeDueSnoozedItems } from "../store/InboxMutations.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { ensureLocalProviderFixtures } from "./devFixtures/fixtureBuilder.ts";
import { syncCalendarAndAgents } from "./syncCalendarAgents.ts";
import { syncChatData } from "./syncChatData.ts";
import { syncLiveDesktopProviders } from "./syncLiveProviders.ts";
import { syncMailFromDisk } from "./syncMailFromDisk.ts";
import { syncNotesFromDisk, syncRemindersFromDisk } from "./syncNotesReminders.ts";

/** Runs one complete provider sync pass for either `live` or `local-fixtures` mode. */
export function runProviderSyncPass(
  store: StoreDb,
  options: {
    readonly mode: "live" | "local-fixtures";
    readonly dataDir: string;
    readonly nowMs: number;
  },
): void {
  if (options.mode === "local-fixtures") {
    const fixturePaths = ensureLocalProviderFixtures(
      NodePath.join(options.dataDir, "local-fixtures"),
      options.nowMs,
    );
    syncMailFromDisk(store, {
      mailRoot: fixturePaths.mailRoot,
      nowMs: options.nowMs,
      isFixture: true,
    });
    syncNotesFromDisk(store, fixturePaths.notesDbPath);
    syncRemindersFromDisk(store, fixturePaths.remindersDir);
    syncChatData(store, options.nowMs);
    syncCalendarAndAgents(store, options.nowMs);
  } else {
    syncMailFromDisk(store, { nowMs: options.nowMs, isFixture: false });
    syncNotesFromDisk(store);
    syncRemindersFromDisk(store);
    syncLiveDesktopProviders(store, { nowMs: options.nowMs });
  }
  wakeDueSnoozedItems(store, options.nowMs);
}
