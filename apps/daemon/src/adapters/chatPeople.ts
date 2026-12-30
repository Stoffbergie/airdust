// @effect-diagnostics globalDate:off
import { isBotPersonKey, isSlackAppId } from "../store/chatAuthorId.ts";
import {
  listChatMemberKeys,
  listPeopleReadSince,
  saveChatMembers,
  saveChatPeople,
} from "../store/chatPeople.ts";
import {
  describePersonPresence,
  readPresenceObservation,
  rememberPersonPresence,
  rememberPersonStatus,
} from "../store/peoplePresence.ts";
import { toPersonKey } from "../store/personPictures.ts";
import { DAY_MS, sqlAll } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { readBusyDays, readBusyDaysOfBusy } from "./chatBusyTimes.ts";
import { readChatContainerMeta, updateChatContainerMeta } from "./chatContainerMeta.ts";
import { isChatContainerActive } from "./chatContainerStore.ts";
import type { ChatDriver, ChatPersonFacts, PresenceQuestion } from "./chatDriver.ts";
import type { ReachableChatConversation } from "./chatOpenedConversations.ts";
import { refreshPersonPicture } from "./chatPeoplePictures.ts";
import { askPeoplePresence } from "./chatPeoplePresence.ts";
import { noteChatProblem } from "./chatReach.ts";
import { findUsableConversation, toConversationRef } from "./chatReading.ts";

const MEMBERS_READ_AGAIN_AFTER_MS = 10 * 60_000;
/** How long an answer about a person is good for, in a list of members and on a card of their own. */
const PERSON_READ_AGAIN_AFTER_MS = { list: DAY_MS, card: 60 * 60_000 };
const ASK_AGAIN_AFTER_MS = 10 * 60_000;
const PRESENCE_ASK_AGAIN_AFTER_MS = 30_000;
/** Slack answers for one person at a time. Short enough that no state runs out in between. */
const SLACK_LIST_ASK_AGAIN_AFTER_MS = 150_000;
/** Few enough that a person whose card opens next still gets a turn within the same minute. */
const MAX_PRESENCE_READS = { teams: 200, slack: 15, whatsapp: 0 };

/**
 * When a person nobody knows was last asked about, so they are not looked up at every visit. Kept
 * apart for lists, because in a long one not everybody gets asked about.
 */
const askedAtMs = new Map<string, number>();

/** When people were last asked whether they are there, also those who gave no answer. */
const presenceAskedAtMs = new Map<string, number>();

const runningReads = new Map<string, Promise<unknown>>();

/** Saves what was read, unless the account or conversation was switched off in the meantime. */
function saveWhileActive(
  store: StoreDb,
  accountId: string,
  containerId: string,
  save: () => boolean,
): boolean {
  return store.transaction(() => isChatContainerActive(store, accountId, containerId) && save());
}

function listKnownBotKeys(store: StoreDb, accountId: string): ReadonlySet<string> {
  const rows = sqlAll<{ readonly person_key: string }>(
    store.db,
    `SELECT person_key FROM chat_people WHERE account_id = ? AND is_bot = 1`,
    accountId,
  );
  return new Set(rows.map((row) => row.person_key));
}

/** Asks whether people are there, those not asked for longest first. Tells whether any answered. */
async function readPresence(
  store: StoreDb,
  driver: ChatDriver,
  containerId: string,
  question: { readonly personIds: ReadonlyArray<string>; readonly shownIn: "list" | "card" },
): Promise<boolean> {
  const { personIds, shownIn } = question;
  const { accountId, isSelf, source } = driver;
  const botKeys = listKnownBotKeys(store, accountId);
  const isSlackList = source === "slack" && shownIn === "list";
  const againAfterMs = isSlackList ? SLACK_LIST_ASK_AGAIN_AFTER_MS : PRESENCE_ASK_AGAIN_AFTER_MS;
  const askKeyOf = (id: string) => `${accountId} ${toPersonKey(id)}`;
  const readAskedMs = (id: string) =>
    Math.max(
      presenceAskedAtMs.get(askKeyOf(id)) ?? 0,
      readPresenceObservation(accountId, id)?.atMs ?? 0,
    );
  const isDue = (id: string) => Date.now() - readAskedMs(id) >= againAfterMs;
  const isBot = (id: string) => isBotPersonKey(id) || botKeys.has(toPersonKey(id));
  const wanted = personIds
    .filter((id) => !isSelf(id) && !isBot(id) && isDue(id))
    .toSorted((a, b) => readAskedMs(a) - readAskedMs(b))
    .slice(0, MAX_PRESENCE_READS[source]);
  let hasAnswer = false;
  const isWanted = () => isChatContainerActive(store, accountId, containerId);
  const onSeen: PresenceQuestion["onSeen"] = (person, seen) => {
    if (!isWanted()) return;
    rememberPersonPresence(accountId, person, seen);
    hasAnswer = true;
  };
  const asked = await askPeoplePresence(driver, wanted, { isWanted, onSeen });
  for (const id of asked) presenceAskedAtMs.set(askKeyOf(id), Date.now());
  return hasAnswer;
}

/** Looks up who people are, keeps and tells every answer that came in, and passes on a failure. */
export async function readPeople(
  store: StoreDb,
  { driver, listed }: ReachableChatConversation,
  question: {
    readonly containerId: string;
    readonly personIds: ReadonlyArray<string>;
    readonly shownIn: "list" | "card";
    readonly onChanged: () => void;
  },
): Promise<void> {
  const { containerId, personIds, shownIn, onChanged } = question;
  const { accountId, isSelf } = driver;
  const nowMs = Date.now();
  const againAfterMs = PERSON_READ_AGAIN_AFTER_MS[shownIn];
  const askKeyOf = (id: string) => `${shownIn} ${accountId} ${toPersonKey(id)}`;
  const fresh = listPeopleReadSince(store.db, accountId, nowMs - againAfterMs);
  const wanted = personIds
    .filter((id) => !fresh.has(toPersonKey(id)))
    .filter((id) => nowMs - (askedAtMs.get(askKeyOf(id)) ?? 0) >= ASK_AGAIN_AFTER_MS);
  if (wanted.length === 0) return;
  const unknown = new Set(wanted.map(askKeyOf));
  let hasNews = false;
  const onFound = (people: ReadonlyArray<ChatPersonFacts>) => {
    const stored = people.map((person) => ({ ...person, isSelf: isSelf(person.personId) }));
    const isNew = saveWhileActive(store, accountId, containerId, () =>
      saveChatPeople(store.db, accountId, stored, Date.now()),
    );
    hasNews ||= isNew;
    for (const { personId } of people) unknown.delete(askKeyOf(personId));
  };
  try {
    await driver.fetchPeople(wanted, { workspaceTeamId: listed.workspaceTeamId, onFound });
    if (isChatContainerActive(store, accountId, containerId)) {
      for (const askKey of unknown) askedAtMs.set(askKey, nowMs);
    }
  } finally {
    if (hasNews) {
      store.bumpRevision();
      onChanged();
    }
  }
}

async function readMembers(
  store: StoreDb,
  containerId: string,
  { driver, listed }: ReachableChatConversation,
): Promise<boolean> {
  const { membersReadAtMs = 0 } = readChatContainerMeta(store, containerId);
  if (Date.now() - membersReadAtMs < MEMBERS_READ_AGAIN_AFTER_MS) return false;
  const { personIds, isComplete } = await driver.fetchMemberIds(toConversationRef(listed));
  const hasMoved = saveWhileActive(store, driver.accountId, containerId, () => {
    updateChatContainerMeta(store, containerId, {
      membersReadAtMs: Date.now(),
      hasAllMembers: isComplete,
    });
    const isFirstRead = membersReadAtMs === 0;
    return saveChatMembers(store.db, containerId, { personIds, isComplete }) || isFirstRead;
  });
  if (hasMoved) store.bumpRevision();
  return hasMoved;
}

/** Runs a read, or waits for the same one that is already running. */
function shareRunning<T>(key: string, read: () => Promise<T>): Promise<T> {
  const running = runningReads.get(key) as Promise<T> | undefined;
  if (running !== undefined) return running;
  const started = read().finally(() => runningReads.delete(key));
  runningReads.set(key, started);
  return started;
}

/** Adds until when people are busy, which nothing else waits for. */
async function tellBusyDays(
  store: StoreDb,
  driver: ChatDriver,
  personIds: ReadonlyArray<string>,
  onChanged: () => void,
): Promise<void> {
  try {
    if (await readBusyDaysOfBusy(store, driver, personIds)) onChanged();
  } catch (err) {
    noteChatProblem(driver.accountId, err);
  }
}

/**
 * Reads who is in a conversation, who they are and whether they are there. Keeps what came in when
 * a later step fails, and then leaves the account alone for as long as its provider asked for.
 */
async function readConversationPeople(
  store: StoreDb,
  containerId: string,
  onChanged: () => void,
): Promise<void> {
  const conversation = findUsableConversation(containerId, store);
  if (conversation === undefined) return;
  const { driver } = conversation;
  try {
    if (await readMembers(store, containerId, conversation)) onChanged();
    if (!isChatContainerActive(store, driver.accountId, containerId)) return;
    const personIds = listChatMemberKeys(store.db, containerId);
    await readPeople(store, conversation, { containerId, personIds, shownIn: "list", onChanged });
    if (!isChatContainerActive(store, driver.accountId, containerId)) return;
    const question = { personIds, shownIn: "list" } as const;
    if (await readPresence(store, driver, containerId, question)) onChanged();
    void tellBusyDays(store, driver, personIds, onChanged);
  } catch (err) {
    noteChatProblem(driver.accountId, err);
  }
}

/** Brings the members of a conversation up to date. Two windows opening it share one read. */
export function refreshChatMembers(
  store: StoreDb,
  containerId: string,
  onChanged: () => void,
): Promise<void> {
  return shareRunning(containerId, () => readConversationPeople(store, containerId, onChanged));
}

/** Asks what someone wrote about themselves, where that does not come with whether they are there. */
async function readStatus(
  { driver, listed }: ReachableChatConversation,
  personId: string,
): Promise<boolean> {
  const { accountId } = driver;
  const status = await driver
    .fetchStatus?.(personId, listed.workspaceTeamId)
    .catch(() => undefined);
  if (status === undefined) return false;
  const before = describePersonPresence(accountId, personId);
  rememberPersonStatus(accountId, personId, status);
  return describePersonPresence(accountId, personId) !== before;
}

async function readPerson(
  store: StoreDb,
  containerId: string,
  personId: string,
  onChanged: () => void,
): Promise<boolean> {
  const conversation = findUsableConversation(containerId, store);
  if (conversation === undefined) return false;
  const { driver, listed } = conversation;
  try {
    const personIds = [personId];
    if (!isSlackAppId(personId)) {
      await readPeople(store, conversation, { containerId, personIds, shownIn: "card", onChanged });
    }
    if (!isChatContainerActive(store, driver.accountId, containerId)) return false;
    const question = { personIds, shownIn: "card" } as const;
    if (await readPresence(store, driver, containerId, question)) onChanged();
    if (!isSlackAppId(personId) && (await readStatus(conversation, personId))) onChanged();
  } catch (err) {
    noteChatProblem(driver.accountId, err);
  }
  if (!isChatContainerActive(store, driver.accountId, containerId)) return false;
  try {
    const hasPicture = await refreshPersonPicture(store, driver, {
      personId,
      teamId: listed.workspaceTeamId,
    });
    if (hasPicture) {
      store.bumpRevision();
      onChanged();
    }
    if (await readBusyDays(store, driver, [personId])) onChanged();
  } catch (err) {
    noteChatProblem(driver.accountId, err);
  }
  return true;
}

/** Reads who one person in a conversation is and whether they are there. */
export function refreshChatPerson(
  store: StoreDb,
  containerId: string,
  personId: string,
  onChanged: () => void,
): Promise<boolean> {
  const key = `${containerId} ${toPersonKey(personId)}`;
  return shareRunning(key, () => readPerson(store, containerId, personId, onChanged));
}
