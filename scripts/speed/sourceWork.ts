// @effect-diagnostics globalDate:off
import * as NodeTest from "node:test";

import { writeMailCursor } from "../../apps/daemon/src/adapters/mail/mailCursors.ts";
import { runLiveSyncPass } from "../../apps/daemon/src/adapters/syncAllProviders.ts";
import { SyncHealth } from "../../apps/daemon/src/adapters/SyncHealth.ts";
import { DEFAULT_LIVE_SYNC_INTERVAL_MS } from "../../apps/daemon/src/server/DaemonRuntime.ts";
import type { StoreDb } from "../../apps/daemon/src/store/StoreDb.ts";
import { receiveMail } from "./madeUpHome.ts";
import { describeQuietPass, describeStoring, NOW_MS } from "./measurements.ts";
import type { SpeedMeasurements } from "./speedLimits.ts";
import { countWork } from "./workCounter.ts";

const MAIL_COUNT = 200;

function readSources(store: StoreDb, reingestMail = false): Promise<void> {
  return runLiveSyncPass(store, {
    nowMs: Date.now(),
    health: new SyncHealth(),
    canReadProtectedSources: true,
    reingestMail,
    shouldStop: () => false,
    onMailRead: () => undefined,
    onProviderSynced: () => undefined,
  });
}

/** Counts storing new mail, storing and indexing it again, and a pass in which nothing changed. */
export async function measureSources(store: StoreDb, homeDir: string): Promise<SpeedMeasurements> {
  await readSources(store);
  receiveMail(homeDir, MAIL_COUNT, NOW_MS);
  const storing = await countWork(store.db, () => readSources(store));
  const stored = store.db.prepare(`SELECT count(*) AS count FROM items WHERE kind = 'mail'`).get();
  if (Number(stored?.["count"]) < MAIL_COUNT) throw new Error("The made-up mail was not stored");
  writeMailCursor(store, "reader_version", "outdated");
  NodeTest.mock.timers.tick(DEFAULT_LIVE_SYNC_INTERVAL_MS);
  const rereading = await countWork(store.db, () => readSources(store, true));
  store.db.exec(`INSERT INTO search_reindex_queue SELECT rowid FROM items WHERE kind = 'mail'`);
  const indexing = await countWork(store.db, () => readSources(store));
  await readSources(store);
  NodeTest.mock.timers.tick(DEFAULT_LIVE_SYNC_INTERVAL_MS);
  const quiet = await countWork(store.db, () => readSources(store));
  return {
    ...describeStoring("storing one mail", storing, MAIL_COUNT),
    ...describeStoring("storing one mail again", rereading, MAIL_COUNT),
    ...describeStoring("indexing one stored mail again", indexing, MAIL_COUNT),
    ...describeQuietPass("a pass over mail, notes and reminders without news", quiet),
  };
}
