// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import { recordStep } from "../feedback/traceRecorder.ts";
import { wakeDueSnoozedItems } from "../store/InboxMutations.ts";
import { reindexQueuedItems } from "../store/SearchReindex.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { listMacApps } from "./appModules.ts";
import { syncChatPresence } from "./chatPresence.ts";
import { ensureLocalProviderFixtures } from "./devFixtures/fixtureBuilder.ts";
import { applyFolderSettings } from "./folderSettings.ts";
import { syncCalendarAndAgents } from "./syncCalendarAgents.ts";
import { syncChatData } from "./syncChatData.ts";
import type { SyncHealth } from "./SyncHealth.ts";
import { syncWhenChanged } from "./unchangedSource.ts";

const lastSyncErrorByLabel = new Map<string, string>();

/** Logs a provider failure once per distinct message so a broken source does not flood the log. */
export function reportSyncError(label: string, err: unknown): void {
  recordStep({ kind: "read", name: label.replaceAll(" ", "-"), error: err });
  const message = err instanceof Error ? err.message : String(err);
  if (lastSyncErrorByLabel.get(label) === message) return;
  lastSyncErrorByLabel.set(label, message);
  const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
  process.stderr.write(`[airdustd] ${label} sync failed: ${detail}\n`);
}

function runSafely(label: string, task: () => void): void {
  try {
    task();
    lastSyncErrorByLabel.delete(label);
  } catch (err) {
    reportSyncError(label, err);
  }
}

/** Says whether it worked. */
async function runSafelyInSteps(label: string, task: () => void | Promise<void>): Promise<boolean> {
  try {
    await task();
    lastSyncErrorByLabel.delete(label);
    return true;
  } catch (err) {
    reportSyncError(label, err);
    return false;
  }
}

function applyChangedFolderSettings(store: StoreDb): void {
  const source = { name: "note-reminder-settings", databases: [] };
  syncWhenChanged(store, source, () => applyFolderSettings(store));
}

/** Loads the seeded demo sources used by the local fixture mode. */
export function syncFixtureProviders(
  store: StoreDb,
  options: { readonly dataDir: string; readonly nowMs: number },
): void {
  const { nowMs } = options;
  const fixtures = ensureLocalProviderFixtures(options.dataDir, nowMs);
  for (const { id, syncSamples } of listMacApps()) {
    runSafely(`fixture-${id}`, () => syncSamples(store, fixtures, nowMs));
  }
  runSafely("fixture-chat", () => syncChatData(store, nowMs));
  runSafely("fixture-calendar", () => syncCalendarAndAgents(store, nowMs));
  runSafely("snooze-wake", () => wakeDueSnoozedItems(store, nowMs));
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
    readonly onMailRead: () => void;
    readonly onProviderSynced: () => void;
  },
): Promise<void> {
  const { nowMs, health, reingestMail, onMailRead, shouldStop, onProviderSynced } = options;
  const pass = { nowMs, reingestMail, onMailRead, shouldStop, onSoFar: onProviderSynced };
  const apps = listMacApps();
  const inReadingOrder = [
    ...apps.filter(({ isReadLast }) => isReadLast !== true),
    ...apps.filter(({ isReadLast }) => isReadLast === true),
  ];
  const trackedSources = inReadingOrder.map(
    (app) => [app.id, () => health.track(app.id, () => app.syncChanged(store, pass))] as const,
  );
  const providers: ReadonlyArray<readonly [string, () => void | Promise<void>]> = [
    ["desktop-providers", () => syncChatPresence(store)],
    ...(options.canReadProtectedSources ? trackedSources : []),
    ["note-reminder-settings", () => applyChangedFolderSettings(store)],
    [
      "search-reindex",
      () => reindexQueuedItems(store, { canReadMailFiles: options.canReadProtectedSources }),
    ],
    ["snooze-wake", () => wakeDueSnoozedItems(store, nowMs)],
  ];
  for (const [label, syncProvider] of providers) {
    await NodeTimersPromises.setImmediate();
    if (shouldStop()) return;
    const { revision } = store;
    const startedAt = Date.now();
    const hasWorked = await runSafelyInSteps(label, syncProvider);
    if (hasWorked && store.revision !== revision)
      recordStep({ kind: "read", name: label, startedAt });
    onProviderSynced();
  }
}
