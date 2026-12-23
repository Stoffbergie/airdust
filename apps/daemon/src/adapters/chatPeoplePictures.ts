// @effect-diagnostics globalDate:off
import {
  deleteOldPersonPictures,
  listFreshPeople,
  type PersonPicture,
  savePersonPicture,
  SELF_PERSON,
  toPersonKey,
} from "../store/personPictures.ts";
import { DAY_MS, sqlAll } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { isChatAccountPaused } from "./chatAccountSync.ts";
import type { ChatDriver } from "./chatDriver.ts";
import {
  classifyChatProblem,
  isNotFound,
  isUnknownToSlack,
  readRetryAfterMs,
} from "./chatProblem.ts";
import { isChatAccountOn } from "./chatSourceSync.ts";

const MAX_PEOPLE_PER_PASS = 40;
const REFUSED_PAUSE_MS = 30 * 60_000;
const FAILED_PERSON_PAUSE_MS = 10 * 60_000;

/** Accounts being read right now, so a slow pass is not started twice. */
const runningAccounts = new Set<string>();
/** Until when an account, or one person in it, is not asked about again. */
const pausedUntilMs = new Map<string, number>();

function isPaused(key: string): boolean {
  return Date.now() < (pausedUntilMs.get(key) ?? 0);
}

interface ListedPerson {
  readonly person: string;
  /** The workspace inside an Enterprise Grid organisation where they were seen. */
  readonly teamId: string | null;
}

/** Lists yourself, the people in the latest one-to-one chats and then whoever wrote last. */
function listPeople(store: StoreDb, { accountId, selfId }: ChatDriver): Map<string, ListedPerson> {
  const others = sqlAll<ListedPerson>(
    store.db,
    `SELECT * FROM (
       SELECT e.value_norm AS person, json_extract(c.meta_json, '$.workspaceTeamId') AS teamId
       FROM containers c
       JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
       WHERE c.account_id = ?1 AND c.kind = 'dm' AND c.is_included = 1
         AND e.value_norm != c.external_id
       ORDER BY json_extract(c.meta_json, '$.latestMs') DESC LIMIT 200)
     UNION ALL SELECT * FROM (
       SELECT i.sender_subject_id, json_extract(c.meta_json, '$.workspaceTeamId')
       FROM items i JOIN containers c ON c.id = i.container_id
       WHERE i.account_id = ?1 AND c.is_included = 1 AND (i.flags_mask & 8) = 0
       ORDER BY i.created_at DESC LIMIT 1000)`,
    accountId,
  );
  const people = new Map<string, ListedPerson>([[SELF_PERSON, { person: selfId, teamId: null }]]);
  for (const other of others) {
    const personKey = toPersonKey(other.person);
    if (!people.get(personKey)?.teamId) people.set(personKey, other);
  }
  return people;
}

/** Asks for one picture. Someone Teams does not know has none. */
async function readPicture(
  driver: ChatDriver,
  { person, teamId }: ListedPerson,
): Promise<PersonPicture | undefined> {
  try {
    return await driver.fetchPicture(person, teamId ?? undefined);
  } catch (err) {
    if (isNotFound(err)) return undefined;
    throw err;
  }
}

/** A refusal mostly concerns the whole account. Skips this person longer, so the others get a turn. */
function pauseAfterProblem(accountId: string, personKey: string, err: unknown): void {
  const problem = classifyChatProblem(err);
  const isRefused = problem === "refused" || problem === "signed_out";
  const accountPauseMs = isRefused ? REFUSED_PAUSE_MS : readRetryAfterMs(err);
  const personPauseMs = problem === "refused" ? DAY_MS : FAILED_PERSON_PAUSE_MS;
  pausedUntilMs.set(accountId, Date.now() + accountPauseMs);
  if (problem === "rate_limited") return;
  pausedUntilMs.set(`${accountId}:${personKey}`, Date.now() + personPauseMs);
}

async function readMissingPictures(
  store: StoreDb,
  driver: ChatDriver,
  isWanted: () => boolean,
): Promise<boolean> {
  const { accountId } = driver;
  const fresh = listFreshPeople(store.db, accountId);
  const missing = [...listPeople(store, driver)].filter(
    ([personKey]) => !fresh.has(personKey) && !isPaused(`${accountId}:${personKey}`),
  );
  let isChanged = false;
  for (const [personKey, listed] of missing.slice(0, MAX_PEOPLE_PER_PASS)) {
    if (!isWanted() || !isChatAccountOn(store, accountId) || isChatAccountPaused(accountId)) break;
    try {
      const picture = await readPicture(driver, listed);
      if (!isWanted()) break;
      if (savePersonPicture(store.db, { accountId, personKey }, picture)) isChanged = true;
    } catch (err) {
      if (isUnknownToSlack(err)) {
        pausedUntilMs.set(`${accountId}:${personKey}`, Date.now() + DAY_MS);
        continue;
      }
      pauseAfterProblem(accountId, personKey, err);
      break;
    }
  }
  if (missing.length === 0 || !isWanted()) return isChanged;
  return deleteOldPersonPictures(store.db, accountId) || isChanged;
}

/**
 * Reads the pictures of the people in an account's stored chats, a few at a time and one after the
 * other. Never changes the account's own state. Returns whether any changed.
 */
export async function refreshPeoplePictures(
  store: StoreDb,
  driver: ChatDriver,
  isWanted: () => boolean,
): Promise<boolean> {
  const { accountId } = driver;
  if (runningAccounts.has(accountId) || isPaused(accountId)) return false;
  if (isChatAccountPaused(accountId)) return false;
  runningAccounts.add(accountId);
  try {
    return await readMissingPictures(store, driver, isWanted);
  } finally {
    runningAccounts.delete(accountId);
  }
}
