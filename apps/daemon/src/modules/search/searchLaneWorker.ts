// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";

import { provideTableCounts, type TableCounts } from "../../store/keptReads.ts";
import { ensureLaterIndexes } from "../../store/laterIndexes.ts";
import { shortenStoredMessages } from "../../store/shorterMessages.ts";
import { StoreConnection } from "../../store/StoreConnection.ts";
import { getMailReader } from "../appModules.ts";
import { registerReaders } from "../registerReaders.ts";
import { queryRelatedItems } from "./RelatedItemsQuery.ts";
import { answerSearch } from "./SearchAnswerQuery.ts";
import { runScopedSearch } from "./SearchEngine.ts";
import type {
  SearchLaneReply,
  SearchLaneRequest,
  SearchLaneResponse,
  SearchLaneWorkerData,
} from "./SearchLane.ts";

const MAIL_REFRESH_INTERVAL_MS = 15_000;
const LONGEST_MAIL_REST_MS = 120_000;
/** Apple Mail writes all the time, and each time all of its mail is compared again. */
const MAIL_REST_PER_WORK = 1000;
/** How long to go without a comparison while no message is new, as a search makes its own. */
const COMPARE_ANYWAY_MS = 30 * 60_000;
/** Leaves the disk to the first answers and the first sync. */
const INDEX_DELAY_MS = 60_000;

const { dbPath, genSab, preparesMail } = NodeWorkerThreads.workerData as SearchLaneWorkerData;
registerReaders();
const mailUpkeep = getMailReader().upkeep;
const latestSeqBySlot = new Int32Array(genSab);
const db = new StoreConnection(dbPath, { readOnly: true, timeout: 100 });
db.exec("PRAGMA temp_store = MEMORY; PRAGMA cache_size = -32000; PRAGMA mmap_size = 0;");

let tableCounts: TableCounts = new Map();
provideTableCounts(db, () => tableCounts);

function run({ task, seq, slot, tableCounts: counts }: SearchLaneRequest): SearchLaneResponse {
  tableCounts = counts;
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
let preparedNewest: string | undefined;
let preparedAtMs = 0;

/** Whether what Apple Mail wrote since the last time was only about mail that is known. */
function hasNoNewMail(newest: string | undefined): boolean {
  const isRecent = performance.now() - preparedAtMs < COMPARE_ANYWAY_MS;
  return isRecent && newest !== undefined && newest === preparedNewest;
}

/**
 * Keeps the words of mail ready for the next search, which looks for new subjects and senders by
 * itself. Rests in between to use a small part of the time at most, however much mail there is, and
 * for longer while no message is new, unless another account may be read by now.
 */
async function keepMailSearchReady(): Promise<void> {
  if (isPreparingMail) return;
  const readableMail = mailUpkeep.describeReadable(db);
  const isSameMail = readableMail === preparedFor;
  if (isSameMail && performance.now() < restsUntilMs) return;
  const newest = mailUpkeep.describeNewest(db);
  if (isSameMail && hasNoNewMail(newest)) return;
  isPreparingMail = true;
  preparedFor = readableMail;
  preparedAtMs = performance.now();
  const before = process.threadCpuUsage();
  const hasWords = mailUpkeep.prepare(db);
  const hasTexts = await mailUpkeep.indexTexts(db);
  preparedNewest = hasWords && hasTexts ? newest : undefined;
  const { user, system } = process.threadCpuUsage(before);
  const restMs = ((user + system) / 1000) * MAIL_REST_PER_WORK;
  restsUntilMs = performance.now() + Math.min(LONGEST_MAIL_REST_MS, restMs);
  isPreparingMail = false;
}

setTimeout(
  () => void ensureLaterIndexes(dbPath).then(() => shortenStoredMessages(dbPath)),
  INDEX_DELAY_MS,
);
if (preparesMail) {
  mailUpkeep.keepWordsIn(NodePath.join(NodePath.dirname(dbPath), "mail-words.sqlite"));
  mailUpkeep.prepare(db);
  setInterval(() => void keepMailSearchReady(), MAIL_REFRESH_INTERVAL_MS);
}
