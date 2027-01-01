// @effect-diagnostics globalDate:off
import { AccessRequests } from "../../apps/daemon/src/modules/agents/AccessRequests.ts";
import { FeedbackDesk } from "../../apps/daemon/src/modules/feedback/FeedbackDesk.ts";
import { OwnPresence } from "../../apps/daemon/src/modules/presence/OwnPresence.ts";
import { SearchLane } from "../../apps/daemon/src/modules/search/SearchLane.ts";
import {
  type DaemonRpcContext,
  dispatchDaemonRpc,
} from "../../apps/daemon/src/server/DaemonRpcHandlers.ts";
import { SnapshotParts } from "../../apps/daemon/src/store/SnapshotParts.ts";
import type { StoreDb } from "../../apps/daemon/src/store/StoreDb.ts";
import { Connectivity } from "../../apps/daemon/src/sync/Connectivity.ts";
import type { SpeedMeasurements } from "./speedLimits.ts";
import { countWork } from "./workCounter.ts";

/** Asks what the window asks, and keeps what each question took. Searches without a worker. */
export class WindowQuestions {
  readonly measured: SpeedMeasurements = {};
  private readonly ctx: DaemonRpcContext;

  constructor(store: StoreDb, dataDir: string) {
    this.ctx = {
      store,
      dataDir,
      searchLane: Object.assign(Object.create(SearchLane.prototype) as SearchLane, { store }),
      accessRequests: new AccessRequests(store),
      snapshotParts: new SnapshotParts(store.tableChanges),
      daemonVersion: "0",
      mode: "live",
      nowMs: Date.now,
      connectivity: this.buildConnectivity(store),
      feedback: new FeedbackDesk({
        dataDir,
        isLive: false,
        isOffline: () => true,
        onChanged: () => undefined,
      }),
      onMutate: () => undefined,
    };
  }

  /** Asks no network, and shows nothing of the owner, as for everyone who did not turn that on. */
  private buildConnectivity(store: StoreDb): Connectivity {
    const options = {
      store,
      nowMs: () => 0,
      isWindowOpen: () => false,
      onChanged: () => undefined,
      onBack: () => undefined,
    };
    const connectivity = new Connectivity({ ...options, mode: "local-fixtures" });
    const ownPresence = new OwnPresence({ ...options, mode: "live", isOffline: () => true });
    return Object.assign(connectivity, { ownPresence });
  }

  /** Counts reading something, and how much the window is sent. */
  async ask(name: string, method: string, params: Record<string, unknown>): Promise<unknown> {
    const { result, work } = await this.count(method, params);
    this.measured[`${name}: SQLite steps`] = { value: work.steps, heaviest: work.heaviest };
    this.measured[`${name}: bytes`] = { value: Buffer.byteLength(JSON.stringify(result)) };
    return result;
  }

  /** Counts changing something, and how many rows that writes. */
  async change(name: string, method: string, params: Record<string, unknown>): Promise<void> {
    const { work } = await this.count(method, params);
    this.measured[`${name}: SQLite steps`] = { value: work.steps, heaviest: work.heaviest };
    this.measured[`${name}: rows written`] = { value: work.rowsWritten };
  }

  /** Asks without keeping what it took. */
  async askAside(method: string, params: Record<string, unknown>): Promise<unknown> {
    return dispatchDaemonRpc(this.ctx, method, params);
  }

  private async count(method: string, params: Record<string, unknown>) {
    let result: unknown;
    const work = await countWork(this.ctx.store.db, async () => {
      result = await dispatchDaemonRpc(this.ctx, method, params);
    });
    return { result, work };
  }
}
