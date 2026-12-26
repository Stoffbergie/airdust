// @effect-diagnostics globalDate:off
import {
  listChatMemberKeys,
  listPeopleReadSince,
  saveChatMembers,
  saveChatPeople,
} from "../store/chatPeople.ts";
import {
  type PersonPresence,
  readMemberPresence,
  rememberMemberPresence,
} from "../store/peoplePresence.ts";
import { toPersonKey } from "../store/personPictures.ts";
import { DAY_MS } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { readChatContainerMeta, updateChatContainerMeta } from "./chatContainerMeta.ts";
import type { ChatDriver, ChatPersonFacts } from "./chatDriver.ts";
import type { ReachableChatConversation } from "./chatOpenedConversations.ts";
import { askPeoplePresence } from "./chatPeoplePresence.ts";
import { noteChatProblem } from "./chatReach.ts";
import { findUsableConversation, toConversationRef } from "./chatReading.ts";

const MEMBERS_READ_AGAIN_AFTER_MS = 10 * 60_000;
/** How long an answer about a person is good for, in a list of members and on a card of their own. */
const PERSON_READ_AGAIN_AFTER_MS = { list: DAY_MS, card: 60 * 60_000 };
const ASK_AGAIN_AFTER_MS = 10 * 60_000;
/** Few enough that a person whose card opens next still gets a turn within the same minute. */
const MAX_PRESENCE_READS = { teams: 200, slack: 15 };

/**
 * When a person nobody knows was last asked about, so they are not looked up at every visit. Kept
 * apart for lists, because in a long one not everybody gets asked about.
 */
const askedAtMs = new Map<string, number>();

async function readPresence(
  driver: ChatDriver,
  personIds: ReadonlyArray<string>,
): Promise<boolean> {
  const { accountId, isSelf, source } = driver;
  const isUnknown = (id: string) => readMemberPresence(accountId, id) === undefined;
  const wanted = personIds
    .filter((id) => !isSelf(id) && isUnknown(id))
    .slice(0, MAX_PRESENCE_READS[source]);
  let hasAnswer = false;
  const onSeen = (person: string, presence: PersonPresence) => {
    rememberMemberPresence(accountId, person, presence);
    hasAnswer = true;
  };
  await askPeoplePresence(driver, wanted, { isWanted: () => true, onSeen });
  return hasAnswer;
}

/** Looks up who people are, keeps and tells every answer that came in, and passes on a failure. */
async function readPeople(
  store: StoreDb,
  { driver, listed }: ReachableChatConversation,
  question: {
    readonly personIds: ReadonlyArray<string>;
    readonly shownIn: "list" | "card";
    readonly onChanged: () => void;
  },
): Promise<void> {
  const { personIds, shownIn, onChanged } = question;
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
    const isNew = store.transaction(() => saveChatPeople(store.db, accountId, stored, Date.now()));
    hasNews ||= isNew;
    for (const { personId } of people) unknown.delete(askKeyOf(personId));
  };
  try {
    await driver.fetchPeople(wanted, { workspaceTeamId: listed.workspaceTeamId, onFound });
    for (const askKey of unknown) askedAtMs.set(askKey, nowMs);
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
  const isFirstRead = membersReadAtMs === 0;
  const hasMoved = store.transaction(() => {
    updateChatContainerMeta(store, containerId, {
      membersReadAtMs: Date.now(),
      hasAllMembers: isComplete,
    });
    return saveChatMembers(store.db, containerId, { personIds, isComplete });
  });
  const isNews = hasMoved || isFirstRead;
  if (isNews) store.bumpRevision();
  return isNews;
}

/**
 * Reads who is in a conversation, who they are and whether they are there. Keeps what came in when
 * a later step fails, and then leaves the account alone for as long as its provider asked for.
 */
export async function refreshChatMembers(
  store: StoreDb,
  containerId: string,
  onChanged: () => void,
): Promise<void> {
  const conversation = findUsableConversation(containerId);
  if (conversation === undefined) return;
  const { driver } = conversation;
  try {
    if (await readMembers(store, containerId, conversation)) onChanged();
    const personIds = listChatMemberKeys(store.db, containerId);
    await readPeople(store, conversation, { personIds, shownIn: "list", onChanged });
    if (await readPresence(driver, personIds)) onChanged();
  } catch (err) {
    noteChatProblem(driver.accountId, err);
  }
}

/** Reads who one person in a conversation is and whether they are there. */
export async function refreshChatPerson(
  store: StoreDb,
  containerId: string,
  personId: string,
  onChanged: () => void,
): Promise<void> {
  const conversation = findUsableConversation(containerId);
  if (conversation === undefined) return;
  try {
    const personIds = [personId];
    await readPeople(store, conversation, { personIds, shownIn: "card", onChanged });
    if (await readPresence(conversation.driver, personIds)) onChanged();
  } catch (err) {
    noteChatProblem(conversation.driver.accountId, err);
  }
}
