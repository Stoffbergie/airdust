// @effect-diagnostics nodeBuiltinImport:off
import * as NodeTest from "node:test";
import * as NodeTimersPromises from "node:timers/promises";

import { Connectivity } from "../../apps/daemon/src/server/Connectivity.ts";
import { DEFAULT_LIVE_SYNC_INTERVAL_MS } from "../../apps/daemon/src/server/DaemonRuntime.ts";
import { LiveSyncEngine } from "../../apps/daemon/src/server/LiveSyncEngine.ts";
import type { StoreDb } from "../../apps/daemon/src/store/StoreDb.ts";
import type { SpeedMeasurements } from "./speedLimits.ts";

const QUIET_TIME_MS = 30 * 60_000;
const TURNS_FOR_A_PASS = 20;

/** Counts how often everything is read while no window is open. */
export async function measurePace(store: StoreDb): Promise<SpeedMeasurements> {
  let passes = 0;
  const connectivity = new Connectivity({
    store,
    mode: "local-fixtures",
    onChanged: () => undefined,
    onBack: () => undefined,
  });
  connectivity.check = () => Promise.resolve();
  connectivity.checkLink = () => {
    passes += 1;
  };
  const engine = new LiveSyncEngine({
    store,
    intervalMs: DEFAULT_LIVE_SYNC_INTERVAL_MS,
    onChanged: () => undefined,
    onChatChanged: () => undefined,
    runOutboxTick: () => Promise.resolve(),
    connectivity,
    isWindowOpen: () => false,
  });
  engine.start();
  for (let passedMs = 0; passedMs < QUIET_TIME_MS; passedMs += DEFAULT_LIVE_SYNC_INTERVAL_MS) {
    NodeTest.mock.timers.tick(DEFAULT_LIVE_SYNC_INTERVAL_MS);
    for (let turn = 0; turn < TURNS_FOR_A_PASS; turn += 1) await NodeTimersPromises.setImmediate();
  }
  engine.stop();
  return { "half an hour without a window: passes over all sources": { value: passes } };
}
