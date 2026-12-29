// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";

import { keepMailWordIndexIn } from "../adapters/mail/mailWordIndex.ts";
import { ensureLaterIndexes } from "./laterIndexes.ts";
import { queryRelatedItems } from "./RelatedItemsQuery.ts";
import { answerSearch } from "./SearchAnswerQuery.ts";
import { runScopedSearch } from "./SearchEngine.ts";
import type {
  SearchLaneReply,
  SearchLaneRequest,
  SearchLaneResponse,
  SearchLaneWorkerData,
} from "./SearchLane.ts";
import { describeReadableMail, indexMailTexts, prepareMailSearch } from "./SearchMailQuery.ts";
import { StoreConnection } from "./StoreConnection.ts";

const MAIL_REFRESH_INTERVAL_MS = 15_000;
const LONGEST_MAIL_REST_MS = 120_000;
/** Apple Mail writes all the time, and each time all of its mail is compared again. */
const MAIL_REST_PER_WORK = 1000;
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
  return runScopedSearch(db, { ...task, includesUnstoredMail: true, isSuperseded });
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

let isPreparingMail = false;
let restsUntilMs = 0;
let preparedFor: string | undefined;

/**
 * Keeps the words of mail ready for the next search, which looks for new subjects and senders by
 * itself. Rests in between to use a small part of the time at most, however much mail there is,
 * unless another account may be read by now.
 */
async function keepMailSearchReady(): Promise<void> {
  if (isPreparingMail) return;
  const readableMail = describeReadableMail(db);
  if (performance.now() < restsUntilMs && readableMail === preparedFor) return;
  isPreparingMail = true;
  preparedFor = readableMail;
  const before = process.threadCpuUsage();
  prepareMailSearch(db);
  await indexMailTexts(db);
  const { user, system } = process.threadCpuUsage(before);
  const restMs = ((user + system) / 1000) * MAIL_REST_PER_WORK;
  restsUntilMs = performance.now() + Math.min(LONGEST_MAIL_REST_MS, restMs);
  isPreparingMail = false;
}

setTimeout(() => void ensureLaterIndexes(dbPath), INDEX_DELAY_MS);
if (preparesMail) {
  keepMailWordIndexIn(NodePath.join(NodePath.dirname(dbPath), "mail-words.sqlite"));
  prepareMailSearch(db);
  setInterval(() => void keepMailSearchReady(), MAIL_REFRESH_INTERVAL_MS);
}
