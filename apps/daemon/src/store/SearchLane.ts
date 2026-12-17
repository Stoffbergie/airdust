import * as NodeWorkerThreads from "node:worker_threads";

import type { GlobalSearchResponse } from "@airdust/contracts";

import { runScopedSearch } from "./SearchEngine.ts";
import { SEARCH_LANE_WORKER_SOURCE } from "./searchLaneWorkerSource.ts";
import type { StoreDb } from "./StoreDb.ts";

interface PendingSearch {
  readonly resolve: (res: GlobalSearchResponse) => void;
  readonly reject: (err: Error) => void;
  readonly query: string;
  readonly sourceCount: number;
}

/** Dedicated read-only Search Worker lane with per-client cancellation and error recovery. */
export class SearchLane {
  private readonly store: StoreDb;
  private readonly genArr: Int32Array;
  private readonly clientSlots = new Map<string, number>();
  private readonly pending = new Map<number, PendingSearch>();
  private nextReqId = 1;
  private worker: NodeWorkerThreads.Worker | undefined;

  constructor(store: StoreDb) {
    this.store = store;
    const sab = new SharedArrayBuffer(4 * 32);
    this.genArr = new Int32Array(sab);
    if (store.dbPath !== ":memory:") {
      this.spawnWorker(sab);
    }
  }

  private spawnWorker(sab: SharedArrayBuffer): void {
    const w = new NodeWorkerThreads.Worker(SEARCH_LANE_WORKER_SOURCE, {
      eval: true,
      workerData: { dbPath: this.store.dbPath, genSab: sab },
    });
    w.on(
      "message",
      (msg: {
        readonly id: number;
        readonly skipped: boolean;
        readonly response?: GlobalSearchResponse;
      }) => {
        const entry = this.pending.get(msg.id);
        if (entry === undefined) return;
        this.pending.delete(msg.id);
        if (msg.skipped || msg.response === undefined) {
          entry.resolve({
            query: entry.query,
            durationMs: 0,
            sourceCount: entry.sourceCount,
            related: [],
            channels: [],
            attachments: [],
          });
          return;
        }
        entry.resolve(msg.response);
      },
    );
    const failAll = (reason: string) => {
      this.worker = undefined;
      for (const entry of this.pending.values()) {
        entry.reject(new Error(reason));
      }
      this.pending.clear();
    };
    w.on("error", (err) =>
      failAll(`Search worker error: ${err instanceof Error ? err.message : String(err)}`),
    );
    w.on("exit", (code) => {
      if (code !== 0) failAll(`Search worker exited unexpectedly (${String(code)})`);
    });
    this.worker = w;
  }

  private resolveClientSlot(clientKey: string): number {
    const existing = this.clientSlots.get(clientKey);
    if (existing !== undefined) return existing;
    const next = this.clientSlots.size % 32;
    this.clientSlots.set(clientKey, next);
    return next;
  }

  /** Runs an off-main-thread search with per-client `Atomics` latest-wins cancellation. */
  async searchAsync(
    query: string,
    allowedAccounts: ReadonlyArray<{ readonly id: string; readonly seq: number }>,
    clientKey = "ui-palette",
  ): Promise<GlobalSearchResponse> {
    if (this.worker === undefined || query.trim().length === 0) {
      return runScopedSearch(this.store.db, { query, allowedAccounts });
    }
    const slot = this.resolveClientSlot(clientKey);
    const seq = Atomics.add(this.genArr, slot, 1) + 1;
    const id = this.nextReqId;
    this.nextReqId += 1;
    const worker = this.worker;
    return new Promise<GlobalSearchResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, query, sourceCount: allowedAccounts.length });
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      worker.postMessage({ id, slot, seq, query, allowedAccounts });
    });
  }

  close(): void {
    const worker = this.worker;
    this.worker = undefined;
    for (const entry of this.pending.values()) {
      entry.reject(new Error("SearchLane closed"));
    }
    this.pending.clear();
    if (worker !== undefined) {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      worker.postMessage("close");
      void worker.terminate();
    }
  }
}
