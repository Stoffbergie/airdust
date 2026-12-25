// @effect-diagnostics globalTimers:off
import * as NodeWorkerThreads from "node:worker_threads";

import { runScopedSearch } from "./SearchEngine.ts";
import type { SearchLaneReply, SearchLaneRequest, SearchLaneWorkerData } from "./SearchLane.ts";
import { prepareMailSearch } from "./SearchMailQuery.ts";
import { StoreConnection } from "./StoreConnection.ts";

const MAIL_REFRESH_INTERVAL_MS = 15_000;

const { dbPath, genSab, preparesMail } = NodeWorkerThreads.workerData as SearchLaneWorkerData;
const latestSeqBySlot = new Int32Array(genSab);
const db = new StoreConnection(dbPath, { readOnly: true, timeout: 100 });
db.exec("PRAGMA temp_store = MEMORY; PRAGMA cache_size = -32000; PRAGMA mmap_size = 0;");

function answer(request: SearchLaneRequest): SearchLaneReply {
  try {
    const response = runScopedSearch(db, {
      query: request.query,
      allowedAccounts: request.allowedAccounts,
      includesUnstoredMail: true,
      isSuperseded: () => request.seq < Atomics.load(latestSeqBySlot, request.slot),
    });
    return { id: request.id, response };
  } catch (error) {
    return { id: request.id, error: error instanceof Error ? error.message : String(error) };
  }
}

NodeWorkerThreads.parentPort?.on("message", (request: SearchLaneRequest) => {
  NodeWorkerThreads.parentPort?.postMessage(answer(request));
});

if (preparesMail) {
  prepareMailSearch(db);
  setInterval(() => prepareMailSearch(db), MAIL_REFRESH_INTERVAL_MS);
}
