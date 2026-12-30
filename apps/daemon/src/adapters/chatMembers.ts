// @effect-diagnostics globalDate:off
import { saveChatMembers } from "../store/chatPeople.ts";
import { isGroupChat } from "../store/groupChat.ts";
import { DAY_MS, sqlGet } from "../store/queryRows.ts";
import { SELF_FLAG } from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  type ChatContainerMeta,
  chatReadUpToMs,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "./chatContainerMeta.ts";
import { buildChatContainerId, isChatContainerActive } from "./chatContainerStore.ts";
import type { ChatDriver, ChatMessagePage, ListedChatConversation } from "./chatDriver.ts";
import { noteChatProblem } from "./chatReach.ts";

/** Up to this many others in a group, all they write comes in, as from one person. */
const MOST_OTHERS_IN_SMALL_GROUP = 4;
const ASK_AGAIN_AFTER_MS = 2 * 60_000;
const MOST_TRIES = 5;

interface ChatOfDriver {
  readonly driver: ChatDriver;
  readonly listed: ListedChatConversation;
}

/** Groups that were asked for their size in vain, so that they are not asked at every look. */
const failures = new Map<string, { readonly atMs: number; readonly count: number }>();

/** Reads when somebody else wrote the newest stored message. */
function readNewestStoredMs(store: StoreDb, containerId: string): number {
  const row = sqlGet<{ readonly ms: number | null }>(
    store.db,
    `SELECT MAX(created_at) AS ms FROM items
     WHERE container_id = ? AND (flags_mask & ${String(SELF_FLAG)}) = 0`,
    containerId,
  );
  return row?.ms ?? 0;
}

/**
 * The moment from which everything comes in from a group of a few people. What was stored before
 * its size was first asked for is not news.
 */
function readSmallGroupFromMs(store: StoreDb, containerId: string): number {
  const meta = readChatContainerMeta(store, containerId);
  const { smallGroupFromMs, sizeWantedFromMs, completeToMs } = meta;
  const knownFromMs = smallGroupFromMs ?? sizeWantedFromMs;
  if (knownFromMs !== undefined) return knownFromMs;
  const coveredToMs = completeToMs ?? chatReadUpToMs(meta) ?? 0;
  return Math.max(readNewestStoredMs(store, containerId), coveredToMs);
}

/** What to remember of the size of a group. Nothing new when a list cut short does not tell. */
function describeSize(
  store: StoreDb,
  containerId: string,
  { others, isComplete }: { readonly others: number; readonly isComplete: boolean },
): ChatContainerMeta {
  const isLarge = others > MOST_OTHERS_IN_SMALL_GROUP;
  if (!isLarge && !isComplete) return {};
  const known = { isGroupSizeKnown: true, sizeWantedFromMs: undefined };
  if (!isLarge && others > 0) {
    return { ...known, smallGroupFromMs: readSmallGroupFromMs(store, containerId) };
  }
  const { smallGroupFromMs, smallGroupToMs } = readChatContainerMeta(store, containerId);
  const hasGrown = smallGroupFromMs !== undefined;
  return {
    ...known,
    smallGroupFromMs: undefined,
    smallGroupToMs: hasGrown ? readNewestStoredMs(store, containerId) : smallGroupToMs,
  };
}

/** Reads who is in a conversation when that was last done too long ago. Tells whether it changed. */
export async function readChatMembers(
  store: StoreDb,
  { driver, listed }: ChatOfDriver,
  againAfterMs: number,
): Promise<boolean> {
  const { accountId } = driver;
  const { externalId, kind } = listed.container;
  const containerId = buildChatContainerId(accountId, externalId);
  const { membersReadAtMs = 0 } = readChatContainerMeta(store, containerId);
  if (Date.now() - membersReadAtMs < againAfterMs) return false;
  if (!isChatContainerActive(store, accountId, containerId)) return false;
  const { workspaceTeamId } = listed;
  const members = await driver.fetchMemberIds({ externalId, workspaceTeamId });
  const others = members.personIds.filter((id) => !driver.isSelf(id)).length;
  const hasMoved = store.transaction(() => {
    if (!isChatContainerActive(store, accountId, containerId)) return false;
    const isGroup = kind === "dm" && isGroupChat(store.db, containerId);
    updateChatContainerMeta(store, containerId, {
      membersReadAtMs: Date.now(),
      hasAllMembers: members.isComplete,
      ...(isGroup && describeSize(store, containerId, { others, isComplete: members.isComplete })),
    });
    const isFirstRead = membersReadAtMs === 0;
    return saveChatMembers(store.db, containerId, members) || isFirstRead;
  });
  if (hasMoved) store.bumpRevision();
  return hasMoved;
}

/** Remembers from when messages count as new, to ask for the size again a few more times. */
function noteFailedAsk(store: StoreDb, containerId: string, isRefused: boolean): void {
  const count = (failures.get(containerId)?.count ?? 0) + 1;
  failures.set(containerId, { atMs: Date.now(), count });
  if (isRefused || readChatContainerMeta(store, containerId).isGroupSizeKnown === true) return;
  const sizeWantedFromMs =
    count < MOST_TRIES ? readSmallGroupFromMs(store, containerId) : undefined;
  updateChatContainerMeta(store, containerId, { sizeWantedFromMs });
}

/**
 * Finds out whether a group is one of a few people, before its new messages are stored. Asks for
 * its members at most once a day, when something new was written. When that fails it is asked again
 * later, and what came in meanwhile still counts as new.
 */
export async function noteGroupSize(
  store: StoreDb,
  { driver, listed }: ChatOfDriver,
  page: ChatMessagePage,
): Promise<void> {
  const { accountId, externalId, kind } = listed.container;
  const containerId = buildChatContainerId(accountId, externalId);
  if (kind !== "dm" || !isGroupChat(store.db, containerId)) return;
  const { completeToMs = 0, isGroupSizeKnown, ...meta } = readChatContainerMeta(store, containerId);
  const hasNews = page.messages.some(({ createdAtMs }) => createdAtMs > completeToMs);
  if (!hasNews && meta.sizeWantedFromMs === undefined) return;
  if (Date.now() - (failures.get(containerId)?.atMs ?? 0) < ASK_AGAIN_AFTER_MS) return;
  try {
    await readChatMembers(store, { driver, listed }, isGroupSizeKnown === true ? DAY_MS : 0);
    failures.delete(containerId);
  } catch (err) {
    const problem = noteChatProblem(accountId, err);
    if (problem === "rate_limited") throw err;
    noteFailedAsk(store, containerId, problem === "refused");
  }
}
