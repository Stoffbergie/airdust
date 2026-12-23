// @effect-diagnostics globalDate:off
import {
  forgetOldPresence,
  type PersonPresence,
  readPersonPresence,
  rememberPersonPresence,
} from "../store/peoplePresence.ts";
import { sqlAll } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { isChatAccountPaused } from "./chatAccountSync.ts";
import type { ChatDriver } from "./chatDriver.ts";
import { classifyChatProblem, isSignInGone, readRetryAfterMs } from "./chatProblem.ts";
import { isChatAccountOn } from "./chatSourceSync.ts";

const REFUSED_PAUSE_MS = 30 * 60_000;

/** Teams answers for everyone at once, Slack for one person at a time and about 50 a minute. */
const PACE = {
  teams: { everyMs: 60_000, maxPeople: 200 },
  slack: { everyMs: 120_000, maxPeople: 20 },
};

const nextReadMs = new Map<string, number>();

/** Lists the others in the one-to-one chats of an account, latest chat first. */
function listPeople(store: StoreDb, { accountId, source, isSelf }: ChatDriver) {
  return sqlAll<{ readonly containerId: string; readonly person: string }>(
    store.db,
    `SELECT c.id AS containerId, e.value_norm AS person
     FROM containers c
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     WHERE c.account_id = ? AND c.kind = 'dm' AND c.is_included = 1 AND e.value_norm != c.external_id
     ORDER BY MAX(COALESCE((SELECT MAX(i.created_at) FROM items i
                            WHERE i.container_id = c.id AND (i.flags_mask & 64) = 0), 0),
                  COALESCE(json_extract(c.meta_json, '$.latestMs'), 0)) DESC`,
    accountId,
  )
    .filter(({ person }) => !isSelf(person))
    .slice(0, PACE[source].maxPeople);
}

/** Waits longer when that was asked for or the question is not allowed, never shorter. */
function pauseAfterProblem(accountId: string, err: unknown): void {
  const problem = classifyChatProblem(err);
  if (problem === "unreachable" || isSignInGone(err)) return;
  const pauseMs = problem === "rate_limited" ? readRetryAfterMs(err) : REFUSED_PAUSE_MS;
  nextReadMs.set(accountId, Math.max(nextReadMs.get(accountId) ?? 0, Date.now() + pauseMs));
}

/**
 * Reads whether the people in an account's latest one-to-one chats are there. Only asks, so the
 * person never looks active because of it. A state nobody confirms runs out by itself. Returns
 * whether anything changed.
 */
export async function refreshPeoplePresence(
  store: StoreDb,
  driver: ChatDriver,
  isWanted: () => boolean = () => true,
): Promise<boolean> {
  const { accountId, source } = driver;
  const isTooSoon = Date.now() < (nextReadMs.get(accountId) ?? 0);
  if (isTooSoon || isChatAccountPaused(accountId)) return false;
  const chats = listPeople(store, driver);
  if (chats.length === 0) return false;
  nextReadMs.set(accountId, Date.now() + PACE[source].everyMs);
  const hasRunOut = chats.map(({ containerId }) => forgetOldPresence(containerId)).includes(true);
  const before = chats.map(({ containerId }) => readPersonPresence(containerId));
  const people = chats.map(({ person }) => person);
  const isStillWanted = () => isWanted() && isChatAccountOn(store, accountId);
  const seen = new Map<string, PersonPresence>();
  const onSeen = (person: string, presence: PersonPresence) => void seen.set(person, presence);
  await driver
    .fetchPresence(people, { isWanted: isStillWanted, onSeen })
    .catch((err: unknown) => pauseAfterProblem(accountId, err));
  for (const { containerId, person } of chats) {
    const presence = seen.get(person);
    if (presence !== undefined) rememberPersonPresence(containerId, presence);
  }
  const isChanged = chats.some(
    ({ containerId }, index) => readPersonPresence(containerId) !== before[index],
  );
  return isChanged || hasRunOut;
}
