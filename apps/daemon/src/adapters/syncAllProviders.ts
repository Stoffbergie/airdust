// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import { wakeDueSnoozedItems } from "../store/InboxMutations.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { ensureLocalProviderFixtures } from "./devFixtures/fixtureBuilder.ts";
import { syncCalendarAndAgents } from "./syncCalendarAgents.ts";
import { syncChatData } from "./syncChatData.ts";
import { SyncHealth } from "./SyncHealth.ts";
import { syncLiveDesktopProviders } from "./syncLiveProviders.ts";
import { syncMailFromDisk } from "./syncMailFromDisk.ts";
import { syncNotesFromDisk, syncRemindersFromDisk } from "./syncNotesReminders.ts";

function runSafely(health: SyncHealth, label: string, task: () => void): void {
  try {
    task();
    health.recordSuccess(label);
  } catch (err) {
    health.recordFailure(label, err);
  }
}

/** Loads the seeded demo sources used by the local fixture mode. */
export function syncFixtureProviders(
  store: StoreDb,
  options: { readonly dataDir: string; readonly nowMs: number },
): void {
  const { nowMs } = options;
  const health = new SyncHealth();
  const fixtures = ensureLocalProviderFixtures(
    NodePath.join(options.dataDir, "local-fixtures"),
    nowMs,
  );
  runSafely(health, "fixture-mail", () =>
    syncMailFromDisk(store, { mailRoot: fixtures.mailRoot, nowMs, isFixture: true }),
  );
  runSafely(health, "fixture-notes", () => syncNotesFromDisk(store, fixtures.notesDbPath, true));
  runSafely(health, "fixture-reminders", () =>
    syncRemindersFromDisk(store, fixtures.remindersDir, true),
  );
  runSafely(health, "fixture-chat", () => syncChatData(store, nowMs));
  runSafely(health, "fixture-calendar", () => syncCalendarAndAgents(store, nowMs));
  runSafely(health, "snooze-wake", () => wakeDueSnoozedItems(store, nowMs));
}

/**
 * Syncs each live source in turn, letting waiting requests through between sources. Without Full
 * Disk Access the protected sources read as empty, so they are skipped to keep what is stored.
 */
export async function runLiveSyncPass(
  store: StoreDb,
  options: {
    readonly nowMs: number;
    readonly health: SyncHealth;
    readonly canReadProtectedSources: boolean;
    readonly reingestMail: boolean;
    readonly shouldStop: () => boolean;
    readonly onProviderSynced: () => void;
  },
): Promise<void> {
  const { nowMs, reingestMail } = options;
  const protectedSources: ReadonlyArray<readonly [string, () => void]> = [
    ["notes", () => syncNotesFromDisk(store, undefined, false)],
    ["reminders", () => syncRemindersFromDisk(store, undefined, false)],
    ["mail", () => syncMailFromDisk(store, { nowMs, isFixture: false, force: reingestMail })],
  ];
  const providers: ReadonlyArray<readonly [string, () => void]> = [
    ["desktop-providers", () => syncLiveDesktopProviders(store)],
    ...(options.canReadProtectedSources ? protectedSources : []),
    ["snooze-wake", () => wakeDueSnoozedItems(store, nowMs)],
  ];
  for (const [label, syncProvider] of providers) {
    await NodeTimersPromises.setImmediate();
    if (options.shouldStop()) return;
    runSafely(options.health, label, syncProvider);
    options.onProviderSynced();
  }
}
