// @effect-diagnostics globalDate:off
import { asRecord, asString } from "../../formats/jsonValue.ts";

const MAX_PAGES = 5;
const PAGE_SIZE = 100;
/** Enough to see what is new since the pass before, as Teams lists the newest first. */
const NEWEST_SIZE = 10;
/** A little under a minute, so every fourth pass of 15 seconds reads the whole list. */
const WHOLE_LIST_EVERY_MS = 50_000;
/** An account that was not read for this long is no longer in use. */
const FORGET_AFTER_MS = 5 * 60_000;

type TeamsRow = Record<string, unknown>;

interface TeamsListPage {
  readonly rows: ReadonlyArray<TeamsRow>;
  /** Where the conversations after these are, or empty when there are none. */
  readonly nextUrl: string;
}

/** Reads the newest conversations, as many as asked for, or those behind a `nextUrl`. */
type ReadTeamsListPage = (page: number | string) => Promise<TeamsListPage>;

/** Conversations of an account by id, as the last whole list and the newest ones since gave them. */
interface KnownTeamsList {
  readonly rows: Map<string, TeamsRow>;
  readonly wholeAtMs: number;
}

const knownLists = new Map<string, KnownTeamsList>();
/** Counts how often lists were forgotten, so one that was asked for before that is not kept. */
let clearCount = 0;
/** Counts the read marks of an account, so a list from before one does not undo it. */
const readMarkCounts = new Map<string, number>();

/** Forgets every list, so the next one is read as a whole. */
export function clearTeamsLists(): void {
  knownLists.clear();
  readMarkCounts.clear();
  clearCount += 1;
}

/** Moves the read marker of a conversation in the known list, once Teams has taken it. */
export function noteTeamsConversationRead(
  accountKey: string,
  conversationId: string,
  consumptionhorizon: string,
): void {
  const rows = knownLists.get(accountKey)?.rows;
  const row = rows?.get(conversationId);
  if (row !== undefined) {
    const properties = { ...asRecord(row["properties"]), consumptionhorizon };
    rows?.set(conversationId, { ...row, properties });
  }
  readMarkCounts.set(accountKey, (readMarkCounts.get(accountKey) ?? 0) + 1);
}

function listMessageTimes(rows: Iterable<TeamsRow>): ReadonlyArray<number> {
  return [...rows]
    .map((row) => asRecord(row["lastMessage"]))
    .map((last) => Date.parse(asString(last["originalarrivaltime"] ?? last["composetime"])))
    .filter((ms) => ms > 0);
}

/** Whether a new message moves its conversation to the start, going by how Teams sorted all. */
function startsWithNewest(rows: ReadonlyArray<TeamsRow>): boolean {
  const oldestAtStart = Math.min(...listMessageTimes(rows.slice(0, NEWEST_SIZE)));
  return Math.max(...listMessageTimes(rows.slice(NEWEST_SIZE))) <= oldestAtStart;
}

/** Adds the newest conversations to those known, unless there can be more news after them. */
async function readNewest(
  accountKey: string,
  readPage: ReadTeamsListPage,
): Promise<ReadonlyArray<TeamsRow> | undefined> {
  const known = knownLists.get(accountKey);
  if (known === undefined || performance.now() - known.wholeAtMs >= WHOLE_LIST_EVERY_MS) return;
  const knownMs = [...listMessageTimes(known.rows.values())].toSorted((a, b) => b - a);
  const [newestKnownMs, lastOfNewestMs] = [knownMs[0], knownMs[NEWEST_SIZE - 1]];
  if (known.rows.size <= NEWEST_SIZE || !newestKnownMs || !lastOfNewestMs) return;
  const clearCountBefore = clearCount;
  const readMarksBefore = readMarkCounts.get(accountKey);
  const { rows: newest, nextUrl } = await readPage(NEWEST_SIZE);
  if (nextUrl === "") return;
  const oldestReadMs = Math.min(...listMessageTimes(newest.slice(0, NEWEST_SIZE)));
  const reachesKnown = oldestReadMs >= lastOfNewestMs && oldestReadMs < newestKnownMs;
  if (!reachesKnown || clearCount !== clearCountBefore) return;
  if (readMarkCounts.get(accountKey) !== readMarksBefore) return;
  for (const row of newest) known.rows.set(asString(row["id"]), row);
  return [...known.rows.values()];
}

/**
 * Reads the conversations of an account, and whether those are certainly all of them. Mostly asks
 * only for the newest, and takes the others as they were listed less than a minute before. That is
 * not all for certain, but has all news, unlike a list that is cut.
 */
export async function readTeamsList(
  accountKey: string,
  readPage: ReadTeamsListPage,
): Promise<{
  readonly rows: ReadonlyArray<TeamsRow>;
  readonly isComplete: boolean;
  readonly isCut: boolean;
}> {
  const clearCountBefore = clearCount;
  const newest = await readNewest(accountKey, readPage);
  if (newest !== undefined) return { rows: newest, isComplete: false, isCut: false };
  const wholeAtMs = performance.now();
  for (const [key, known] of knownLists) {
    if (key === accountKey || wholeAtMs - known.wholeAtMs > FORGET_AFTER_MS) knownLists.delete(key);
  }
  const readMarksBefore = readMarkCounts.get(accountKey);
  const rows: Array<TeamsRow> = [];
  let nextPage: number | string = PAGE_SIZE;
  for (let count = 0; count < MAX_PAGES && nextPage !== ""; count += 1) {
    const page: TeamsListPage = await readPage(nextPage);
    rows.push(...page.rows);
    nextPage = page.nextUrl;
  }
  const isCurrent =
    clearCount === clearCountBefore && readMarkCounts.get(accountKey) === readMarksBefore;
  if (isCurrent && startsWithNewest(rows)) {
    const byId = new Map(rows.map((row) => [asString(row["id"]), row]));
    knownLists.set(accountKey, { rows: byId, wholeAtMs });
  }
  return { rows, isComplete: nextPage === "", isCut: nextPage !== "" };
}
