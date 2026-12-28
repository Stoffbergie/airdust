// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";

import { keepMailWordIndexIn } from "../adapters/mail/mailWordIndex.ts";
import { queryRelatedItems } from "./RelatedItemsQuery.ts";
import { answerSearch } from "./SearchAnswerQuery.ts";
import { runScopedSearch } from "./SearchEngine.ts";
import type {
  SearchLaneReply,
  SearchLaneRequest,
  SearchLaneResponse,
  SearchLaneWorkerData,
} from "./SearchLane.ts";
import { prepareMailSearch } from "./SearchMailQuery.ts";
import { ensureSenderNameIndex } from "./senderNameIndex.ts";
import { StoreConnection } from "./StoreConnection.ts";

const MAIL_REFRESH_INTERVAL_MS = 15_000;
/** Leaves the disk to the first answers and the first sync. */
const INDEX_DELAY_MS = 60_000;

const { dbPath, genSab, preparesMail } = NodeWorkerThreads.workerData as SearchLaneWorkerData;
const latestSeqBySlot = new Int32Array(genSab);
const db = new StoreConnection(dbPath, { readOnly: true, timeout: 100 });
db.exec("PRAGMA temp_store = MEMORY; PRAGMA cache_size = -32000; PRAGMA mmap_size = 0;");

function run({ task, seq, slot }: SearchLaneRequest): SearchLaneResponse {
  const isSuperseded = () => seq < Atomics.load(latestSeqBySlot, slot);
  if (task.kind === "related") return queryRelatedItems(db, task.look, isSuperseded);
  if (task.kind === "answer") return answerSearch(db, task.request, isSuperseded);
  const { query, allowedAccounts, isFixtureMode } = task;
  return runScopedSearch(db, {
    query,
    allowedAccounts,
    isFixtureMode,
    includesUnstoredMail: true,
    isSuperseded,
  });
}

function answer(request: SearchLaneRequest): SearchLaneReply {
  try {
    return { id: request.id, response: run(request) };
  } catch (error) {
    return { id: request.id, error: error instanceof Error ? error.message : String(error) };
  }
}

NodeWorkerThreads.parentPort?.on("message", (request: SearchLaneRequest) => {
  NodeWorkerThreads.parentPort?.postMessage(answer(request));
});

setTimeout(() => void ensureSenderNameIndex(dbPath), INDEX_DELAY_MS);
if (preparesMail) {
  keepMailWordIndexIn(NodePath.join(NodePath.dirname(dbPath), "mail-words.sqlite"));
  prepareMailSearch(db);
  setInterval(() => prepareMailSearch(db), MAIL_REFRESH_INTERVAL_MS);
}
