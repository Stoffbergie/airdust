// @effect-diagnostics globalDate:off
import { DAY_MS, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { TableReads } from "../../../store/TableChanges.ts";
import { isTemporaryPictureError } from "../../files/temporaryPictureError.ts";
import {
  deleteOldPersonPictures,
  listFreshPeople,
  type PersonPicture,
  savePersonPicture,
  SELF_PERSON,
  toPersonKey,
} from "../../people/store/personPictures.ts";
import type { ChatDriver } from "../sync/chatDriver.ts";
import { classifyChatProblem, isPersonUnknown, readRetryAfterMs } from "../sync/chatProblem.ts";
import { isChatAccountPaused } from "../sync/chatReach.ts";
import { isChatAccountOn } from "../sync/chatSourceSync.ts";

const MAX_PEOPLE_PER_PASS = 40;
const MAX_CHATS = 200;
/** Its pictures are files on this Mac, so nobody is asked for them. */
const MAX_WHATSAPP_CHATS = 1000;
const REFUSED_PAUSE_MS = 30 * 60_000;
const FAILED_PERSON_PAUSE_MS = 10 * 60_000;
const NOBODY_MISSING_PAUSE_MS = 60_000;
const NOBODY_NEW_PAUSE_MS = 10 * 60_000;

/** Accounts being read right now, so a slow pass is not started twice. */
const runningAccounts = new Set<string>();
/** Individual on-demand person picture lookups currently in flight, keyed by account and person. */
const runningPeople = new Map<string, Promise<boolean>>();
/** Until when an account, or one person in it, is not asked about again. */
const pausedUntilMs = new Map<string, number>();
interface CompleteLook {
  /** When this was last seen to be still so. */
  readonly atMs: number;
  /** When to look again even if nothing was stored. */
  readonly againAtMs: number;
  readonly messages: string | undefined;
  readonly reads: TableReads;
}

/** The last look at an account in which nobody was missing a picture who could be asked about. */
const completeLooks = new Map<string, CompleteLook>();

function extendPause(key: string, untilMs: number): void {
  pausedUntilMs.set(key, Math.max(pausedUntilMs.get(key) ?? 0, untilMs));
}

function isPaused(key: string): boolean {
  return Date.now() < (pausedUntilMs.get(key) ?? 0);
}

interface ListedPerson {
  readonly person: string;
  /** The workspace inside an Enterprise Grid organisation where they were seen. */
  readonly teamId: string | null;
}

/** Who, or which group, the latest direct chats are with. */
function listLatestChatsSql(condition: string): string {
  return `SELECT e.value_norm AS person, json_extract(c.meta_json, '$.workspaceTeamId') AS teamId,
      json_extract(c.meta_json, '$.latestMs') AS latestMs
    FROM containers c
    JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
    WHERE c.account_id = ?1 AND c.kind = 'dm' AND c.is_included = 1 AND ${condition}
    ORDER BY latestMs DESC LIMIT ?2`;
}

/**
 * Lists yourself, the people in the latest one-to-one chats and then whoever wrote last. Only
 * WhatsApp has pictures of groups to read, so it has those among its one-to-one chats.
 */
function listPeople(
  store: StoreDb,
  { accountId, selfId, source }: ChatDriver,
): Map<string, ListedPerson> {
  const others = sqlAll<ListedPerson>(
    store.db,
    `SELECT person, teamId FROM (
       SELECT * FROM (${listLatestChatsSql("e.value_norm != c.external_id")})
       UNION ALL SELECT * FROM (
         ${listLatestChatsSql("e.value_norm = c.external_id AND c.source = 'whatsapp'")})
       ORDER BY latestMs DESC)
     UNION ALL SELECT * FROM (
       SELECT i.sender_subject_id, json_extract(c.meta_json, '$.workspaceTeamId')
       FROM items i JOIN containers c ON c.id = i.container_id
       WHERE i.account_id = ?1 AND c.is_included = 1 AND (i.flags_mask & 8) = 0
       ORDER BY i.created_at DESC LIMIT 1000)`,
    accountId,
    source === "whatsapp" ? MAX_WHATSAPP_CHATS : MAX_CHATS,
  );
  const people = new Map<string, ListedPerson>([[SELF_PERSON, { person: selfId, teamId: null }]]);
  for (const other of others) {
    const personKey = toPersonKey(other.person);
    if (!people.get(personKey)?.teamId) people.set(personKey, other);
  }
  return people;
}

/**
 * Differs once a message of the account came or went. Reads only an index. The sum is too large for
 * a number here, so SQLite writes it out.
 */
function describeMessages(store: StoreDb, accountId: string): string | undefined {
  return sqlGet<{ readonly messages: string }>(
    store.db,
    `SELECT count(*) || ' ' || IFNULL(sum(created_at), 0) AS messages FROM items
     WHERE account_id = ?`,
    accountId,
  )?.messages;
}

/** Leaves out the conversations themselves, which almost every sync writes to. */
function hasNobodyNew(store: StoreDb, accountId: string, last: CompleteLook): boolean {
  const { tableChanges } = store;
  if (tableChanges.isUnchanged(last.reads, ["containers"])) return true;
  return (
    tableChanges.isUnchanged(last.reads, ["containers", "items"]) &&
    describeMessages(store, accountId) === last.messages
  );
}

/**
 * Whether somebody may be without a picture: the account got messages or one-to-one chats since
 * everyone had one, or it is time again. Finds that out at most once a minute.
 */
function mayMissSomeone(store: StoreDb, accountId: string): boolean {
  const last = completeLooks.get(accountId);
  if (last === undefined) return true;
  const nowMs = Date.now();
  if (nowMs - last.atMs < NOBODY_MISSING_PAUSE_MS) return false;
  if (nowMs >= last.againAtMs || !hasNobodyNew(store, accountId, last)) return true;
  completeLooks.set(accountId, { ...last, atMs: nowMs });
  return false;
}

function readPicture(
  driver: ChatDriver,
  { person, teamId }: ListedPerson,
): Promise<PersonPicture | undefined> {
  return driver.fetchPicture(person, teamId ?? undefined);
}

/** A refusal mostly concerns the whole account. Skips this person longer, so the others get a turn. */
function pauseAfterProblem(accountId: string, personKey: string, err: unknown): void {
  const problem = classifyChatProblem(err);
  const isRefused = problem === "refused" || problem === "signed_out";
  const accountPauseMs = isRefused ? REFUSED_PAUSE_MS : readRetryAfterMs(err);
  const personPauseMs = problem === "refused" ? DAY_MS : FAILED_PERSON_PAUSE_MS;
  const nowMs = Date.now();
  extendPause(accountId, nowMs + accountPauseMs);
  if (problem === "rate_limited") return;
  extendPause(`${accountId}:${personKey}`, nowMs + personPauseMs);
}

function handlePictureFailure(accountId: string, personKey: string, err: unknown): boolean {
  if (isTemporaryPictureError(err)) {
    extendPause(`${accountId}:${personKey}`, Date.now() + FAILED_PERSON_PAUSE_MS);
    return true;
  }
  if (isPersonUnknown(err)) {
    pausedUntilMs.set(`${accountId}:${personKey}`, Date.now() + DAY_MS);
    return true;
  }
  pauseAfterProblem(accountId, personKey, err);
  return false;
}

async function readMissingPictures(
  store: StoreDb,
  driver: ChatDriver,
  isWanted: () => boolean,
): Promise<boolean> {
  const { accountId } = driver;
  const fresh = listFreshPeople(store.db, accountId);
  const { value: people, reads } = store.tableChanges.record(() => listPeople(store, driver));
  const withoutPicture = [...people].filter(([personKey]) => !fresh.has(personKey));
  const missing = withoutPicture.filter(([personKey]) => !isPaused(`${accountId}:${personKey}`));
  if (missing.length === 0) {
    const atMs = Date.now();
    const pauseEndsMs = withoutPicture.map(
      ([personKey]) => pausedUntilMs.get(`${accountId}:${personKey}`) ?? atMs,
    );
    completeLooks.set(accountId, {
      atMs,
      againAtMs: Math.min(atMs + NOBODY_NEW_PAUSE_MS, ...pauseEndsMs),
      messages: describeMessages(store, accountId),
      reads,
    });
    return false;
  }
  let isChanged = false;
  for (const [personKey, listed] of missing.slice(0, MAX_PEOPLE_PER_PASS)) {
    if (!isWanted() || !isChatAccountOn(store, accountId) || isChatAccountPaused(accountId)) break;
    try {
      const picture = await readPicture(driver, listed);
      if (!isWanted()) break;
      if (savePersonPicture(store.db, { accountId, personKey }, picture)) isChanged = true;
    } catch (err) {
      if (!handlePictureFailure(accountId, personKey, err)) break;
    }
  }
  if (!isWanted()) return isChanged;
  return deleteOldPersonPictures(store.db, accountId) || isChanged;
}

async function fetchAndSavePersonPicture(
  store: StoreDb,
  driver: ChatDriver,
  person: {
    readonly personKey: string;
    readonly fetchId: string;
    readonly teamId: string | null;
  },
): Promise<boolean> {
  const { accountId } = driver;
  const { personKey, fetchId, teamId } = person;
  try {
    const picture = await readPicture(driver, { person: fetchId, teamId });
    if (!isChatAccountOn(store, accountId)) return false;
    return savePersonPicture(store.db, { accountId, personKey }, picture);
  } catch (err) {
    if (isPersonUnknown(err)) {
      extendPause(`${accountId}:${personKey}`, Date.now() + DAY_MS);
      return false;
    }
    pauseAfterProblem(accountId, personKey, err);
    return false;
  }
}

/** Reads one person's picture on demand when their card opens and it is not cached yet. */
export function refreshPersonPicture(
  store: StoreDb,
  driver: ChatDriver,
  person: { readonly personId: string; readonly teamId?: string | undefined },
): Promise<boolean> {
  const { accountId } = driver;
  const isSelf = driver.isSelf(person.personId);
  const personKey = isSelf ? SELF_PERSON : toPersonKey(person.personId);
  const dedupeKey = `${accountId}:${personKey}`;
  const inFlight = runningPeople.get(dedupeKey);
  if (inFlight !== undefined) return inFlight;
  if (
    runningAccounts.has(accountId) ||
    !isChatAccountOn(store, accountId) ||
    isPaused(accountId) ||
    isPaused(dedupeKey) ||
    isChatAccountPaused(accountId) ||
    listFreshPeople(store.db, accountId).has(personKey)
  ) {
    return Promise.resolve(false);
  }
  const started = fetchAndSavePersonPicture(store, driver, {
    personKey,
    fetchId: isSelf ? driver.selfId : person.personId,
    teamId: person.teamId ?? null,
  }).finally(() => runningPeople.delete(dedupeKey));
  runningPeople.set(dedupeKey, started);
  return started;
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
  if (!mayMissSomeone(store, accountId)) return false;
  runningAccounts.add(accountId);
  try {
    return await readMissingPictures(store, driver, isWanted);
  } finally {
    runningAccounts.delete(accountId);
  }
}
