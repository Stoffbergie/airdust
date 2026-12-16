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

const lastSyncErrorByLabel = new Map<string, string>();

function runSafely(label: string, task: () => void): void {
  try {
    task();
    lastSyncErrorByLabel.delete(label);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (lastSyncErrorByLabel.get(label) === message) return;
    lastSyncErrorByLabel.set(label, message);
    const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
    process.stderr.write(`[airdustd] ${label} sync failed: ${detail}\n`);
  }
}

/** Runs one complete provider sync pass with per-provider failure isolation. */
export function runProviderSyncPass(
  store: StoreDb,
  options: {
    readonly mode: "live" | "local-fixtures";
    readonly dataDir: string;
    readonly nowMs: number;
    readonly forceMail?: boolean | undefined;
  },
): void {
  if (options.mode === "local-fixtures") {
    const fixturePaths = ensureLocalProviderFixtures(
      NodePath.join(options.dataDir, "local-fixtures"),
      options.nowMs,
    );
    runSafely("fixture-mail", () =>
      syncMailFromDisk(store, {
        mailRoot: fixturePaths.mailRoot,
        nowMs: options.nowMs,
        isFixture: true,
      }),
    );
    runSafely("fixture-notes", () => syncNotesFromDisk(store, fixturePaths.notesDbPath, true));
    runSafely("fixture-reminders", () =>
      syncRemindersFromDisk(store, fixturePaths.remindersDir, true),
    );
    runSafely("fixture-chat", () => syncChatData(store, options.nowMs));
    runSafely("fixture-calendar", () => syncCalendarAndAgents(store, options.nowMs));
  } else {
    runSafely("mail", () =>
      syncMailFromDisk(store, {
        nowMs: options.nowMs,
        isFixture: false,
        force: options.forceMail,
      }),
    );
    runSafely("notes", () => syncNotesFromDisk(store, undefined, false));
    runSafely("reminders", () => syncRemindersFromDisk(store, undefined, false));
    runSafely("desktop-providers", () => syncLiveDesktopProviders(store));
  }
  runSafely("snooze-wake", () => wakeDueSnoozedItems(store, options.nowMs));
}
