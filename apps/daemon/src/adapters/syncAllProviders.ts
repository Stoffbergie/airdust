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

function runSafely(task: () => void): void {
  try {
    task();
  } catch {
    void 0;
  }
}

/** Runs one complete provider sync pass with per-provider failure isolation. */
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
    runSafely(() =>
      syncMailFromDisk(store, {
        mailRoot: fixturePaths.mailRoot,
        nowMs: options.nowMs,
        isFixture: true,
      }),
    );
    runSafely(() => syncNotesFromDisk(store, fixturePaths.notesDbPath, true));
    runSafely(() => syncRemindersFromDisk(store, fixturePaths.remindersDir, true));
    runSafely(() => syncChatData(store, options.nowMs));
    runSafely(() => syncCalendarAndAgents(store, options.nowMs));
  } else {
    runSafely(() => syncMailFromDisk(store, { nowMs: options.nowMs, isFixture: false }));
    runSafely(() => syncNotesFromDisk(store, undefined, false));
    runSafely(() => syncRemindersFromDisk(store, undefined, false));
    runSafely(() => syncLiveDesktopProviders(store));
  }
  runSafely(() => wakeDueSnoozedItems(store, options.nowMs));
}
