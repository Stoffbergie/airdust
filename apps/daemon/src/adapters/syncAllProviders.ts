// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import type { ConfiguredSourceId } from "@airdust/contracts";

import { recordStep } from "../feedback/traceRecorder.ts";
import { wakeDueSnoozedItems } from "../store/InboxMutations.ts";
import { reindexQueuedItems } from "../store/SearchReindex.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { syncChatPresence } from "./chatPresence.ts";
import { ensureLocalProviderFixtures } from "./devFixtures/fixtureBuilder.ts";
import { findEnvelopeIndex } from "./mail/mailPaths.ts";
import { applyNoteAndReminderSettings } from "./noteReminderSettings.ts";
import { DEFAULT_NOTES_DB } from "./notes/noteStoreReader.ts";
import { listReminddFiles } from "./reminders/reminddReader.ts";
import { syncCalendarAndAgents } from "./syncCalendarAgents.ts";
import { syncChatData } from "./syncChatData.ts";
import type { SyncHealth } from "./SyncHealth.ts";
import { syncMailFromDisk, syncMailInSteps } from "./syncMailFromDisk.ts";
import { syncNotesFromDisk, syncRemindersFromDisk } from "./syncNotesReminders.ts";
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

function syncChangedNotes(store: StoreDb): void {
  const source = { name: "notes", databases: [DEFAULT_NOTES_DB] };
  syncWhenChanged(store, source, () => syncNotesFromDisk(store));
}

function syncChangedReminders(store: StoreDb): void {
  const source = { name: "reminders", databases: listReminddFiles() };
  syncWhenChanged(store, source, () => syncRemindersFromDisk(store));
}

function applyChangedNoteAndReminderSettings(store: StoreDb): void {
  const source = { name: "note-reminder-settings", databases: [] };
  syncWhenChanged(store, source, () => applyNoteAndReminderSettings(store));
}

/** Loads the seeded demo sources used by the local fixture mode. */
export function syncFixtureProviders(
  store: StoreDb,
  options: { readonly dataDir: string; readonly nowMs: number },
): void {
  const { nowMs } = options;
  const fixtures = ensureLocalProviderFixtures(options.dataDir, nowMs);
  runSafely("fixture-mail", () =>
    syncMailFromDisk(store, { mailRoot: fixtures.mailRoot, nowMs, isFixture: true }),
  );
  runSafely("fixture-notes", () => syncNotesFromDisk(store, fixtures.notesDbPath, true));
  runSafely("fixture-reminders", () => syncRemindersFromDisk(store, fixtures.remindersDir, true));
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
  const { nowMs, health, reingestMail } = options;
  const protectedSources: ReadonlyArray<
    readonly [ConfiguredSourceId, () => void | Promise<void | boolean>]
  > = [
    ["notes", () => syncChangedNotes(store)],
    ["reminders", () => syncChangedReminders(store)],
    [
      "mail",
      async () => {
        await syncMailInSteps(store, {
          nowMs,
          force: reingestMail,
          shouldStop: options.shouldStop,
          onSoFar: options.onProviderSynced,
        });
        const wasRead = findEnvelopeIndex() !== undefined;
        if (wasRead) options.onMailRead();
        return wasRead;
      },
    ],
  ];
  const trackedSources = protectedSources.map(
    ([source, syncSource]) => [source, () => health.track(source, syncSource)] as const,
  );
  const providers: ReadonlyArray<readonly [string, () => void | Promise<void>]> = [
    ["desktop-providers", () => syncChatPresence(store)],
    ...(options.canReadProtectedSources ? trackedSources : []),
    ["note-reminder-settings", () => applyChangedNoteAndReminderSettings(store)],
    [
      "search-reindex",
      () => reindexQueuedItems(store, { canReadMailFiles: options.canReadProtectedSources }),
    ],
    ["snooze-wake", () => wakeDueSnoozedItems(store, nowMs)],
  ];
  for (const [label, syncProvider] of providers) {
    await NodeTimersPromises.setImmediate();
    if (options.shouldStop()) return;
    const { revision } = store;
    const startedAt = Date.now();
    const hasWorked = await runSafelyInSteps(label, syncProvider);
    if (hasWorked && store.revision !== revision)
      recordStep({ kind: "read", name: label, startedAt });
    options.onProviderSynced();
  }
}
