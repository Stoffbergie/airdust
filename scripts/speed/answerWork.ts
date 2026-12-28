// @effect-diagnostics globalDate:off
import { Connectivity } from "../../apps/daemon/src/server/Connectivity.ts";
import {
  type DaemonRpcContext,
  dispatchDaemonRpc,
} from "../../apps/daemon/src/server/DaemonRpcHandlers.ts";
import { SearchLane } from "../../apps/daemon/src/store/SearchLane.ts";
import { SnapshotParts } from "../../apps/daemon/src/store/SnapshotParts.ts";
import type { StoreDb } from "../../apps/daemon/src/store/StoreDb.ts";
import type { SpeedMeasurements } from "./speedLimits.ts";
import { countWork } from "./workCounter.ts";

/** Counts what it takes to answer the window, and how much it is sent. */
export async function measureAnswers(store: StoreDb, dataDir: string): Promise<SpeedMeasurements> {
  const measured: SpeedMeasurements = {};
  const ctx: DaemonRpcContext = {
    store,
    dataDir,
    searchLane: Object.create(SearchLane.prototype) as SearchLane,
    snapshotParts: new SnapshotParts(store.tableChanges),
    daemonVersion: "0",
    mode: "live",
    nowMs: Date.now,
    connectivity: new Connectivity({
      store,
      mode: "local-fixtures",
      onChanged: () => undefined,
      onBack: () => undefined,
    }),
    onMutate: () => undefined,
  };
  const ask = async (name: string, method: string, params: Record<string, unknown>) => {
    let result: unknown;
    const work = await countWork(store.db, async () => {
      result = await dispatchDaemonRpc(ctx, method, params);
    });
    measured[`${name}: SQLite steps`] = { value: work.steps, heaviest: work.heaviest };
    measured[`${name}: bytes`] = { value: Buffer.byteLength(JSON.stringify(result)) };
    return result;
  };
  const first = await ask("opening the window", "workspace.snapshot", { heldTags: {} });
  const heldTags = (first as { readonly tags: object }).tags;
  await ask("looking again without news", "workspace.snapshot", { heldTags });
  const chat = store.db
    .prepare(
      `SELECT container_id AS id FROM items WHERE kind = 'chat' GROUP BY container_id ORDER BY count(*) DESC LIMIT 1`,
    )
    .get();
  await ask("opening a chat", "chat.getStream", { channelId: chat?.["id"] });
  await ask("asking who is in a chat", "chat.getDetails", { channelId: chat?.["id"] });
  const mail = store.db.prepare(`SELECT max(id) AS id FROM inbox_items WHERE kind = 'mail'`).get();
  await ask("opening a mail", "mail.getDetail", { inboxId: mail?.["id"] });
  return measured;
}
