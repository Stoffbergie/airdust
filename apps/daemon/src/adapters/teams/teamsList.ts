import { asRecord, asString } from "../jsonValue.ts";

const MAX_PAGES = 5;
/** A little under a minute, so every fourth pass of 15 seconds reads the whole list. */
const WHOLE_LIST_EVERY_MS = 50_000;

type TeamsRow = Record<string, unknown>;

interface TeamsListPage {
  readonly rows: ReadonlyArray<TeamsRow>;
  /** Where the conversations after these are, or empty when there are none. */
  readonly nextUrl: string;
}

/** The conversations of an account, and whether those are all of them. */
interface TeamsList {
  readonly rows: ReadonlyArray<TeamsRow>;
  readonly isComplete: boolean;
}

interface KnownTeamsList extends TeamsList {
  readonly wholeAtMs: number;
}

const knownLists = new Map<string, KnownTeamsList>();

/** Forgets every list, so the next one is read as a whole. */
export function clearTeamsLists(): void {
  knownLists.clear();
}

function listMessageTimes(rows: ReadonlyArray<TeamsRow>): ReadonlyArray<number> {
  return rows
    .map((row) => asRecord(row["lastMessage"]))
    .map((last) => Date.parse(asString(last["originalarrivaltime"] ?? last["composetime"])))
    .filter((ms) => ms > 0);
}

/** Finds the last list, unless it is time for a whole one or there can be news after these rows. */
function findKnownList(
  accountKey: string,
  newestRows: ReadonlyArray<TeamsRow>,
): KnownTeamsList | undefined {
  const known = knownLists.get(accountKey);
  if (known === undefined || performance.now() - known.wholeAtMs >= WHOLE_LIST_EVERY_MS) return;
  const knownNewestMs = Math.max(...listMessageTimes(known.rows));
  return Math.min(...listMessageTimes(newestRows)) <= knownNewestMs ? known : undefined;
}

function mergeRows(
  known: ReadonlyArray<TeamsRow>,
  newest: ReadonlyArray<TeamsRow>,
): ReadonlyArray<TeamsRow> {
  return [...new Map([...known, ...newest].map((row) => [asString(row["id"]), row])).values()];
}

/** Whether a new message moves its conversation to the first page, going by how Teams sorted all. */
function hasNewestOnFirstPage([first = [], ...later]: ReadonlyArray<ReadonlyArray<TeamsRow>>) {
  return Math.max(...listMessageTimes(later.flat())) <= Math.min(...listMessageTimes(first));
}

/**
 * Reads the conversations of an account. Mostly asks only for the page with the newest messages,
 * and takes the others as they were listed less than a minute before.
 */
export async function readTeamsList(
  accountKey: string,
  readPage: (url?: string) => Promise<TeamsListPage>,
): Promise<TeamsList> {
  const pages: Array<ReadonlyArray<TeamsRow>> = [];
  let nextUrl: string | undefined;
  while (pages.length < MAX_PAGES && nextUrl !== "") {
    const page = await readPage(nextUrl);
    pages.push(page.rows);
    ({ nextUrl } = page);
    const known = nextUrl === "" ? undefined : findKnownList(accountKey, pages.flat());
    if (known !== undefined) {
      const rows = mergeRows(known.rows, pages.flat());
      knownLists.set(accountKey, { ...known, rows });
      return { rows, isComplete: known.isComplete };
    }
  }
  const list = { rows: pages.flat(), isComplete: nextUrl === "" };
  knownLists.delete(accountKey);
  if (hasNewestOnFirstPage(pages)) {
    knownLists.set(accountKey, { ...list, wholeAtMs: performance.now() });
  }
  return list;
}
