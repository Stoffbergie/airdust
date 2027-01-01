import * as NodeTest from "node:test";

import { lockTeamsSession } from "../../apps/daemon/src/modules/teams/signIn/tokenStore.ts";
import { syncLiveTeamsAsync } from "../../apps/daemon/src/modules/teams/syncTeams.ts";
import { DEFAULT_LIVE_SYNC_INTERVAL_MS } from "../../apps/daemon/src/server/DaemonRuntime.ts";
import type { StoreDb } from "../../apps/daemon/src/store/StoreDb.ts";
import { signInToMadeUpTeams } from "./madeUpTeams.ts";
import { describeQuietPass, describeStoring, NOW_MS } from "./measurements.ts";
import type { SpeedMeasurements } from "./speedLimits.ts";
import { measureStoreSize } from "./storeSize.ts";
import { countWork } from "./workCounter.ts";

const CHAT_COUNT = 150;
const QUIET_TIME_MS = 60_000;

/** Counts storing chats, their size, and what Teams is asked in a minute in which nobody wrote. */
export async function measureChats(store: StoreDb, homeDir: string): Promise<SpeedMeasurements> {
  const teams = await signInToMadeUpTeams(homeDir, { chatCount: CHAT_COUNT, nowMs: NOW_MS });
  const readChats = () => syncLiveTeamsAsync(store, undefined, teams.deps);
  const storing = await countWork(store.db, readChats);
  const stored = store.db
    .prepare(`SELECT count(DISTINCT container_id) AS count FROM items WHERE kind = 'chat'`)
    .get();
  if (Number(stored?.["count"]) < CHAT_COUNT) throw new Error("The made-up chats were not stored");
  Object.assign(teams.traffic, { requests: 0, bytes: 0 });
  const quiet = await countWork(store.db, async () => {
    for (let passedMs = 0; passedMs < QUIET_TIME_MS; passedMs += DEFAULT_LIVE_SYNC_INTERVAL_MS) {
      NodeTest.mock.timers.tick(DEFAULT_LIVE_SYNC_INTERVAL_MS);
      await readChats();
    }
  });
  const name = `a minute of passes over ${String(CHAT_COUNT)} chats without news`;
  lockTeamsSession();
  return {
    ...describeStoring("storing one chat", storing, CHAT_COUNT),
    ...describeQuietPass(name, quiet),
    [`${name}: requests`]: { value: teams.traffic.requests },
    [`${name}: bytes received`]: { value: teams.traffic.bytes },
    ...measureStoreSize(homeDir),
  };
}
