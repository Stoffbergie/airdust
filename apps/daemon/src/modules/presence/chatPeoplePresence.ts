// @effect-diagnostics globalDate:off
import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { TableReads } from "../../store/TableChanges.ts";
import { isBotPersonKey } from "../chat/store/messages/chatAuthorId.ts";
import type { ChatDriver, PresenceQuestion } from "../chat/sync/chatDriver.ts";
import { classifyChatProblem, isSignInGone, readRetryAfterMs } from "../chat/sync/chatProblem.ts";
import { isChatAccountPaused } from "../chat/sync/chatReach.ts";
import { isChatAccountOn } from "../chat/sync/chatSourceSync.ts";
import { learnActivity } from "./store/peopleActivity.ts";
import {
  describePersonPresence,
  forgetOldPresence,
  forgetPersonPresence,
  rememberPersonPresence,
} from "./store/peoplePresence.ts";

const REFUSED_PAUSE_MS = 30 * 60_000;

/**
 * Teams answers for everyone at once, Slack for one person at a time and about 50 a minute.
 * WhatsApp keeps nothing about it on this Mac.
 */
const PACE = {
  teams: { everyMs: 55_000, maxPeople: 200, maxPeoplePerMinute: 1000 },
  slack: { everyMs: 120_000, maxPeople: 20, maxPeoplePerMinute: 40 },
  whatsapp: { everyMs: 600_000, maxPeople: 0, maxPeoplePerMinute: 0 },
};
const MINUTE_MS = 60_000;

const nextReadMs = new Map<string, number>();
const pausedUntilMs = new Map<string, number>();
/** How many people were asked about in an account and when, in the last minute. */
const recentlyAsked = new Map<
  string,
  ReadonlyArray<{ readonly atMs: number; readonly count: number }>
>();

interface ChatPartner {
  readonly person: string;
  readonly isBot: number;
}

interface ListedPartners {
  readonly value: ReadonlyArray<ChatPartner>;
  readonly reads: TableReads;
}

function readPartners(store: StoreDb, accountId: string): Array<ChatPartner> {
  return sqlAll<ChatPartner>(
    store.db,
    `SELECT e.value_norm AS person,
            EXISTS (
              SELECT 1 FROM chat_people p
              WHERE p.account_id = c.account_id AND p.person_key = lower(e.value_norm)
                AND p.is_bot = 1
            ) AS isBot
     FROM containers c
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     WHERE c.account_id = ? AND c.kind = 'dm' AND c.is_included = 1 AND e.value_norm != c.external_id
     ORDER BY MAX(COALESCE((SELECT MAX(i.created_at) FROM items i
                            WHERE i.container_id = c.id AND (i.flags_mask & 64) = 0), 0),
                  COALESCE(json_extract(c.meta_json, '$.latestMs'), 0)) DESC`,
    accountId,
  );
}

const listedPartners = new WeakMap<StoreDb, Map<string, ListedPartners>>();

/** Lists who the one-to-one chats of an account are with, or what it listed before while still true. */
function listPartners(store: StoreDb, accountId: string): ReadonlyArray<ChatPartner> {
  const known = listedPartners.get(store) ?? new Map<string, ListedPartners>();
  listedPartners.set(store, known);
  const last = known.get(accountId);
  if (last !== undefined && store.tableChanges.isUnchanged(last.reads)) return last.value;
  const listed = store.tableChanges.record(() => readPartners(store, accountId));
  known.set(accountId, listed);
  return listed.value;
}

/** Lists the others in the one-to-one chats of an account, latest chat first, excluding bots. */
function listPeople(store: StoreDb, { accountId, source, isSelf }: ChatDriver) {
  const people: Array<string> = [];
  for (const row of listPartners(store, accountId)) {
    if (row.isBot === 1 || isBotPersonKey(row.person)) {
      forgetPersonPresence(accountId, row.person);
      continue;
    }
    if (!isSelf(row.person)) people.push(row.person);
  }
  return people.slice(0, PACE[source].maxPeople);
}

/** Waits longer when that was asked for or the question is not allowed, never shorter. */
function pauseAfterProblem(accountId: string, err: unknown): void {
  const problem = classifyChatProblem(err);
  if (problem === "unreachable" || isSignInGone(err)) return;
  const pauseMs = problem === "rate_limited" ? readRetryAfterMs(err) : REFUSED_PAUSE_MS;
  pausedUntilMs.set(accountId, Math.max(pausedUntilMs.get(accountId) ?? 0, Date.now() + pauseMs));
}

/** Keeps as many people as may be asked about now, and counts them for the whole account. */
function takeWithinPace(
  { accountId, source }: ChatDriver,
  people: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const nowMs = Date.now();
  const recent = (recentlyAsked.get(accountId) ?? []).filter(
    ({ atMs }) => nowMs - atMs < MINUTE_MS,
  );
  const used = recent.reduce((total, { count }) => total + count, 0);
  const { maxPeople, maxPeoplePerMinute } = PACE[source];
  const left = Math.max(0, Math.min(maxPeople, maxPeoplePerMinute - used));
  const allowed = people.slice(0, left);
  recentlyAsked.set(accountId, [...recent, { atMs: nowMs, count: allowed.length }]);
  return allowed;
}

/**
 * Asks whether people are there, as many as the account may ask about now. All questions share one
 * pace and one pause. A state nobody asked about stays unknown until the next time. Returns who was
 * asked about. When that broke off it names only the first, so that another one is first next
 * time.
 */
export async function askPeoplePresence(
  driver: ChatDriver,
  people: ReadonlyArray<string>,
  question: PresenceQuestion,
): Promise<ReadonlyArray<string>> {
  const { accountId } = driver;
  if (Date.now() < (pausedUntilMs.get(accountId) ?? 0)) return [];
  const allowed = takeWithinPace(driver, people);
  if (allowed.length === 0) return [];
  return driver.fetchPresence(allowed, question).then(
    () => allowed,
    (err: unknown) => {
      pauseAfterProblem(accountId, err);
      return allowed.slice(0, 1);
    },
  );
}

/**
 * Reads whether the people in an account's latest one-to-one chats are there. Only asks, so the
 * person never looks active because of it. A state nobody confirms runs out by itself. Looks up
 * what people did here at the same time, so that opening a chat need not. Returns whether anything
 * changed.
 */
export async function refreshPeoplePresence(
  store: StoreDb,
  driver: ChatDriver,
  isWanted: () => boolean = () => true,
): Promise<boolean> {
  const { accountId, source } = driver;
  const waitUntilMs = Math.max(nextReadMs.get(accountId) ?? 0, pausedUntilMs.get(accountId) ?? 0);
  const isTooSoon = Date.now() < waitUntilMs;
  if (isTooSoon || isChatAccountPaused(accountId)) return false;
  const people = listPeople(store, driver);
  if (people.length === 0) return false;
  nextReadMs.set(accountId, Date.now() + PACE[source].everyMs);
  const hasRunOut = people.map((person) => forgetOldPresence(accountId, person)).includes(true);
  const before = people.map((person) => describePersonPresence(accountId, person));
  const isStillWanted = () =>
    isWanted() && isChatAccountOn(store, accountId) && !isChatAccountPaused(accountId);
  const onSeen: PresenceQuestion["onSeen"] = (person, seen) =>
    rememberPersonPresence(accountId, person, seen);
  await askPeoplePresence(driver, people, { isWanted: isStillWanted, onSeen });
  if (isStillWanted()) learnActivity(store.db, accountId);
  const isChanged = people.some(
    (person, index) => describePersonPresence(accountId, person) !== before[index],
  );
  return isChanged || hasRunOut;
}
