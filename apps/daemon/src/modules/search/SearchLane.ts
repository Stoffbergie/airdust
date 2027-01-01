import * as NodeSea from "node:sea";
import * as NodeWorkerThreads from "node:worker_threads";

import type { GlobalSearchResponse, RelatedItemView, SearchAnswerView } from "@airdust/contracts";

import type { TableCounts } from "../../store/keptReads.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { queryRelatedItems, type RelatedLook } from "./RelatedItemsQuery.ts";
import { answerSearch, type SearchAnswerRequest } from "./SearchAnswerQuery.ts";
import { runScopedSearch, type ScopedSearchOptions } from "./SearchEngine.ts";

/** Startup data handed to the search worker. */
export interface SearchLaneWorkerData {
  readonly dbPath: string;
  readonly genSab: SharedArrayBuffer;
  /** Whether to read Apple Mail ahead of the first search. Off for the sample data. */
  readonly preparesMail: boolean;
}

type LaneSearch = Omit<ScopedSearchOptions, "includesUnstoredMail" | "isSuperseded">;

/** What the search worker is asked to do. */
export type SearchLaneTask =
  | (LaneSearch & { readonly kind: "search" })
  | { readonly kind: "related"; readonly look: RelatedLook }
  | { readonly kind: "answer"; readonly request: SearchAnswerRequest };

/** One request posted to the search worker. */
export interface SearchLaneRequest {
  readonly id: number;
  readonly slot: number;
  readonly seq: number;
  readonly task: SearchLaneTask;
  /** How often the tables had changed when this was asked, to read only those again that did. */
  readonly tableCounts: TableCounts;
}

/** What the worker found for a task. */
export type SearchLaneResponse =
  | GlobalSearchResponse
  | ReadonlyArray<RelatedItemView>
  | SearchAnswerView;

/** The worker's answer to one request. A failed one carries its error and no response. */
export type SearchLaneReply =
  | { readonly id: number; readonly response: SearchLaneResponse }
  | { readonly id: number; readonly error: string };

interface PendingRequest {
  readonly slot: number;
  readonly resolve: (response: SearchLaneResponse) => void;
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
  private readonly relatedSlots = new Map<string, number>();
  private nextRelatedSlot = 0;
  private readonly pending = new Map<number, PendingRequest>();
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

  private resolveRelatedSlot(clientKey: string): number {
    const existing = this.relatedSlots.get(clientKey);
    if (existing !== undefined) {
      this.relatedSlots.delete(clientKey);
      this.relatedSlots.set(clientKey, existing);
      return existing;
    }
    const busy = new Set(Array.from(this.pending.values(), (entry) => entry.slot));
    const used = new Set(this.relatedSlots.values());
    let slot: number | undefined;
    for (let step = 0; step < 30; step += 1) {
      const candidate = ((this.nextRelatedSlot + step) % 30) + 2;
      if (!used.has(candidate) && !busy.has(candidate)) {
        slot = candidate;
        break;
      }
    }
    if (slot === undefined) {
      const idleEntry = [...this.relatedSlots.entries()].find(([, s]) => !busy.has(s));
      if (idleEntry !== undefined) {
        this.relatedSlots.delete(idleEntry[0]);
        slot = idleEntry[1];
      } else {
        slot = (this.nextRelatedSlot % 30) + 2;
      }
    }
    this.nextRelatedSlot += 1;
    this.relatedSlots.set(clientKey, slot);
    return slot;
  }

  private resolveClientSlot(clientKey: string): number {
    if (clientKey.startsWith("related:")) return this.resolveRelatedSlot(clientKey);
    if (clientKey === "ui-palette") return 0;
    if (clientKey === "search-window") return 1;
    const existing = this.clientSlots.get(clientKey);
    if (existing !== undefined) return existing;
    const next = (this.clientSlots.size % 30) + 2;
    this.clientSlots.set(clientKey, next);
    return next;
  }

  /** Has the worker do a task, in place of the last one of the same client. */
  private async postTask(
    worker: NodeWorkerThreads.Worker,
    clientKey: string,
    task: SearchLaneTask,
  ): Promise<SearchLaneResponse> {
    const slot = this.resolveClientSlot(clientKey);
    const seq = Atomics.add(this.genArr, slot, 1) + 1;
    return this.post(worker, { slot, seq, task });
  }

  private async post(
    worker: NodeWorkerThreads.Worker,
    { slot, seq, task }: Omit<SearchLaneRequest, "id" | "tableCounts">,
  ): Promise<SearchLaneResponse> {
    const id = this.nextReqId;
    this.nextReqId += 1;
    return new Promise<SearchLaneResponse>((resolve, reject) => {
      this.pending.set(id, { slot, resolve, reject });
      const tableCounts = this.store.tableChanges.listCounts();
      const request: SearchLaneRequest = { id, slot, seq, task, tableCounts };
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      worker.postMessage(request);
    });
  }

  /** Runs an off-main-thread search with per-client `Atomics` latest-wins cancellation. */
  async searchAsync(
    query: string,
    allowedAccounts: ReadonlyArray<{ readonly id: string; readonly seq: number }>,
    clientKey = "ui-palette",
    isFixtureMode = false,
  ): Promise<GlobalSearchResponse> {
    if (this.worker === undefined || query.trim().length === 0) {
      return runScopedSearch(this.store.db, { query, allowedAccounts, isFixtureMode });
    }
    const task: SearchLaneTask = { kind: "search", query, allowedAccounts, isFixtureMode };
    return (await this.postTask(this.worker, clientKey, task)) as GlobalSearchResponse;
  }

  /** Searches for a connection. Each search is answered, also when another one starts meanwhile. */
  async searchForConnection(search: LaneSearch): Promise<GlobalSearchResponse> {
    if (this.worker === undefined) {
      return runScopedSearch(this.store.db, { ...search, includesUnstoredMail: true });
    }
    const task: SearchLaneTask = { ...search, kind: "search" };
    const request = { slot: 0, seq: Number.MAX_SAFE_INTEGER, task };
    return (await this.post(this.worker, request)) as GlobalSearchResponse;
  }

  /** Finds what is worth a look before a meeting. Only the last meeting of one client runs. */
  async findRelatedAsync(
    look: RelatedLook,
    clientKey?: string,
  ): Promise<ReadonlyArray<RelatedItemView>> {
    if (this.worker === undefined) return queryRelatedItems(this.store.db, look);
    const task: SearchLaneTask = { kind: "related", look };
    const slotKey =
      clientKey === undefined
        ? `related:anon-${String(this.nextReqId % 32)}`
        : `related:${clientKey}`;
    return (await this.postTask(this.worker, slotKey, task)) as ReadonlyArray<RelatedItemView>;
  }

  /** Answers the search window off the main thread. A newer request makes an older one stop. */
  async answerAsync(request: SearchAnswerRequest): Promise<SearchAnswerView> {
    if (this.worker === undefined) {
      return answerSearch(this.store.db, request);
    }
    const task: SearchLaneTask = { kind: "answer", request };
    return (await this.postTask(this.worker, "search-window", task)) as SearchAnswerView;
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
