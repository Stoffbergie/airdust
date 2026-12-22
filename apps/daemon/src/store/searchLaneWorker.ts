import { DatabaseSync } from "node:sqlite";
import * as NodeWorkerThreads from "node:worker_threads";

import { runScopedSearch } from "./SearchEngine.ts";
import type { SearchLaneRequest, SearchLaneWorkerData } from "./SearchLane.ts";

const { dbPath, genSab } = NodeWorkerThreads.workerData as SearchLaneWorkerData;
const latestSeqBySlot = new Int32Array(genSab);
const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 100 });
db.exec("PRAGMA temp_store = MEMORY; PRAGMA cache_size = -32000; PRAGMA mmap_size = 0;");

NodeWorkerThreads.parentPort?.on("message", (request: SearchLaneRequest) => {
  const response = runScopedSearch(db, {
    query: request.query,
    allowedAccounts: request.allowedAccounts,
    isSuperseded: () => request.seq < Atomics.load(latestSeqBySlot, request.slot),
  });
  NodeWorkerThreads.parentPort?.postMessage({ id: request.id, response });
});
