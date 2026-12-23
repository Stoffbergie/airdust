import * as NodeSea from "node:sea";
import * as NodeWorkerThreads from "node:worker_threads";

import type { GlobalSearchResponse } from "@airdust/contracts";

import { runScopedSearch } from "./SearchEngine.ts";
import type { StoreDb } from "./StoreDb.ts";

/** Startup data handed to the search worker. */
export interface SearchLaneWorkerData {
  readonly dbPath: string;
  readonly genSab: SharedArrayBuffer;
  /** Whether to read Apple Mail ahead of the first search. Off for the sample data. */
  readonly preparesMail: boolean;
}

/** One search request posted to the search worker. */
export interface SearchLaneRequest {
  readonly id: number;
  readonly slot: number;
  readonly seq: number;
  readonly query: string;
  readonly allowedAccounts: ReadonlyArray<{ readonly id: string; readonly seq: number }>;
}

/** The worker's answer to one request. A failed search carries its error and no response. */
export type SearchLaneReply =
  | { readonly id: number; readonly response: GlobalSearchResponse }
  | { readonly id: number; readonly error: string };

interface PendingSearch {
  readonly resolve: (res: GlobalSearchResponse) => void;
  readonly reject: (err: Error) => void;
}

function resolveWorkerUrl(): URL {
  if (NodeSea.isSea()) {
    const source = NodeSea.getAsset("searchLaneWorker.mjs", "utf8");
    return new URL(`data:text/javascript,${encodeURIComponent(source)}`);
  }
  const extension = import.meta.url.endsWith(".ts") ? "ts" : "mjs";
  return new URL(`./searchLaneWorker.${extension}`, import.meta.url);
}

/** Dedicated read-only Search Worker lane with per-client cancellation and error recovery. */
export class SearchLane {
  private readonly store: StoreDb;
  private readonly preparesMail: boolean;
  private readonly genArr: Int32Array;
  private readonly clientSlots = new Map<string, number>();
  private readonly pending = new Map<number, PendingSearch>();
  private nextReqId = 1;
  private worker: NodeWorkerThreads.Worker | undefined;

  constructor(store: StoreDb, options: { readonly preparesMail: boolean }) {
    this.store = store;
    this.preparesMail = options.preparesMail;
    const sab = new SharedArrayBuffer(4 * 32);
    this.genArr = new Int32Array(sab);
    if (store.dbPath !== ":memory:") {
      this.spawnWorker(sab);
    }
  }

  /** Starts the worker, and another one when it stops after it has worked. */
  private spawnWorker(sab: SharedArrayBuffer): void {
    const workerData: SearchLaneWorkerData = {
      dbPath: this.store.dbPath,
      genSab: sab,
      preparesMail: this.preparesMail,
    };
    const w = new NodeWorkerThreads.Worker(resolveWorkerUrl(), { workerData });
    let hasAnswered = false;
    w.on("message", (reply: SearchLaneReply) => {
      hasAnswered = true;
      const entry = this.pending.get(reply.id);
      this.pending.delete(reply.id);
      if ("error" in reply) entry?.reject(new Error(reply.error));
      else entry?.resolve(reply.response);
    });
    const failAll = (reason: string) => {
      if (this.worker !== w) return;
      this.worker = undefined;
      for (const entry of this.pending.values()) {
        entry.reject(new Error(reason));
      }
      this.pending.clear();
      if (hasAnswered) this.spawnWorker(sab);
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
      this.pending.set(id, { resolve, reject });
      const request: SearchLaneRequest = { id, slot, seq, query, allowedAccounts };
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      worker.postMessage(request);
    });
  }

  close(): void {
    const worker = this.worker;
    this.worker = undefined;
    for (const entry of this.pending.values()) {
      entry.reject(new Error("SearchLane closed"));
    }
    this.pending.clear();
    void worker?.terminate();
  }
}
