// @effect-diagnostics globalDate:off
import { DAY_MS, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  type ChatContainerMeta,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "../list/chatContainerMeta.ts";
import { buildChatContainerId, isChatContainerActive } from "../store/list/chatContainerStore.ts";
import { isGroupChat } from "../store/list/groupChat.ts";
import { SELF_FLAG } from "../store/list/shownInChannel.ts";
import { saveChatMembers } from "../store/people/storedChatPeople.ts";
import type { ChatDriver, ChatMessagePage, ListedChatConversation } from "../sync/chatDriver.ts";
import { noteChatProblem } from "../sync/chatReach.ts";

/** Up to this many others in a group, all they write makes a notification, as from one person. */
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
 * The moment from which everything makes a notification in a group of a few people. What was stored
 * before its size was first asked for is not news.
 */
function readSmallGroupFromMs(
  store: StoreDb,
  containerId: string,
  { smallGroupFromMs, sizeWantedFromMs, completeToMs }: ChatContainerMeta,
): number {
  const knownFromMs = smallGroupFromMs ?? sizeWantedFromMs;
  if (knownFromMs !== undefined) return knownFromMs;
  return Math.max(readNewestStoredMs(store, containerId), completeToMs ?? 0);
}

/** What to remember of the size of a group. Nothing new when a list cut short does not tell. */
function describeSize(
  store: StoreDb,
  { containerId, meta }: { readonly containerId: string; readonly meta: ChatContainerMeta },
  { others, isComplete }: { readonly others: number; readonly isComplete: boolean },
): ChatContainerMeta {
  const isLarge = others > MOST_OTHERS_IN_SMALL_GROUP;
  if (!isLarge && !isComplete) return {};
  const known = { isGroupSizeKnown: true, sizeWantedFromMs: undefined };
  if (!isLarge && others > 0) {
    return { ...known, smallGroupFromMs: readSmallGroupFromMs(store, containerId, meta) };
  }
  const hasGrown = meta.smallGroupFromMs !== undefined;
  return {
    ...known,
    smallGroupFromMs: undefined,
    smallGroupToMs: hasGrown ? readNewestStoredMs(store, containerId) : meta.smallGroupToMs,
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
    const { isComplete } = members;
    const meta = readChatContainerMeta(store, containerId);
    const size = isGroup ? describeSize(store, { containerId, meta }, { others, isComplete }) : {};
    const { smallGroupFromMs } = { ...meta, ...size };
    updateChatContainerMeta(store, containerId, {
      membersReadAtMs: Date.now(),
      hasAllMembers: isComplete,
      ...size,
    });
    const isFirstRead = membersReadAtMs === 0;
    const isSizeNews = smallGroupFromMs !== meta.smallGroupFromMs;
    const isMoved = saveChatMembers(store.db, containerId, members);
    return isMoved || isFirstRead || isSizeNews;
  });
  if (hasMoved) store.bumpRevision();
  return hasMoved;
}

/** Remembers from when messages count as new, to ask for an unknown size a few more times. */
function noteFailedAsk(store: StoreDb, containerId: string, isFinal: boolean): void {
  const count = (failures.get(containerId)?.count ?? 0) + 1;
  failures.set(containerId, { atMs: Date.now(), count });
  const meta = readChatContainerMeta(store, containerId);
  if (meta.isGroupSizeKnown === true) return;
  const isAskedAgain = !isFinal && count < MOST_TRIES;
  const sizeWantedFromMs = isAskedAgain
    ? readSmallGroupFromMs(store, containerId, meta)
    : undefined;
  updateChatContainerMeta(store, containerId, { sizeWantedFromMs });
}

/**
 * Finds out whether a group is one of a few people, before its new messages are stored. Asks for
 * its members at most once a day, when something new was written. When that fails it is asked again
 * later, and what came in meanwhile still counts as new.
 */
export async function noteGroupSize(
  store: StoreDb,
  {
    driver,
    listed,
    isStillOn,
  }: ChatOfDriver & { readonly isStillOn?: (() => boolean) | undefined },
  page: ChatMessagePage,
): Promise<void> {
  const { accountId, externalId, kind } = listed.container;
  const containerId = buildChatContainerId(accountId, externalId);
  if (kind !== "dm" || !isGroupChat(store.db, containerId)) return;
  const { completeToMs = 0, isGroupSizeKnown, ...meta } = readChatContainerMeta(store, containerId);
  const hasNews = page.messages.some(({ createdAtMs }) => createdAtMs > completeToMs);
  if (!hasNews && meta.sizeWantedFromMs === undefined) return;
  if (Date.now() - (failures.get(containerId)?.atMs ?? 0) < ASK_AGAIN_AFTER_MS) return;
  if (isStillOn?.() === false) return;
  try {
    await readChatMembers(store, { driver, listed }, isGroupSizeKnown === true ? DAY_MS : 0);
    if (readChatContainerMeta(store, containerId).isGroupSizeKnown === true) {
      failures.delete(containerId);
    } else noteFailedAsk(store, containerId, true);
  } catch (err) {
    const problem = noteChatProblem(accountId, err);
    noteFailedAsk(store, containerId, problem === "refused");
    if (problem === "rate_limited") throw err;
  }
}
