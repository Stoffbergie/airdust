// @effect-diagnostics globalDate:off
import { saveChatMembers } from "../store/chatPeople.ts";
import { isGroupChat } from "../store/groupChat.ts";
import { DAY_MS } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  type ChatContainerMeta,
  chatReadUpToMs,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "./chatContainerMeta.ts";
import { buildChatContainerId, isChatContainerActive } from "./chatContainerStore.ts";
import type {
  ChatDriver,
  ChatMemberIds,
  ChatMessagePage,
  ListedChatConversation,
} from "./chatDriver.ts";
import { noteChatProblem } from "./chatReach.ts";

/** Up to this many others in a group, all they write comes in, as from one person. */
const MOST_OTHERS_IN_SMALL_GROUP = 4;

interface ChatOfDriver {
  readonly driver: ChatDriver;
  readonly listed: ListedChatConversation;
}

/**
 * The moment from which everything in a group comes in, or nothing while it is not one of a few
 * people. What was there before that was known is not news.
 */
function readSmallGroupFromMs(
  meta: ChatContainerMeta,
  { personIds, isComplete }: ChatMemberIds,
  isSelf: ChatDriver["isSelf"],
): number | undefined {
  const others = personIds.filter((id) => !isSelf(id)).length;
  if (!isComplete || others === 0 || others > MOST_OTHERS_IN_SMALL_GROUP) return undefined;
  return meta.smallGroupFromMs ?? meta.completeToMs ?? chatReadUpToMs(meta) ?? 0;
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
  const hasMoved = store.transaction(() => {
    if (!isChatContainerActive(store, accountId, containerId)) return false;
    const meta = readChatContainerMeta(store, containerId);
    const isGroup = kind === "dm" && isGroupChat(store.db, containerId);
    updateChatContainerMeta(store, containerId, {
      membersReadAtMs: Date.now(),
      hasAllMembers: members.isComplete,
      isGroupSizeKnown: isGroup || undefined,
      smallGroupFromMs: isGroup ? readSmallGroupFromMs(meta, members, driver.isSelf) : undefined,
    });
    const isFirstRead = membersReadAtMs === 0;
    return saveChatMembers(store.db, containerId, members) || isFirstRead;
  });
  if (hasMoved) store.bumpRevision();
  return hasMoved;
}

/**
 * Finds out whether a group is one of a few people, before its new messages are stored. Asks for
 * its members at most once a day, and only when something new was written.
 */
export async function noteGroupSize(
  store: StoreDb,
  { driver, listed }: ChatOfDriver,
  page: ChatMessagePage,
): Promise<void> {
  const { accountId, externalId, kind } = listed.container;
  const containerId = buildChatContainerId(accountId, externalId);
  if (kind !== "dm" || !isGroupChat(store.db, containerId)) return;
  const { completeToMs = 0, isGroupSizeKnown } = readChatContainerMeta(store, containerId);
  if (!page.messages.some(({ createdAtMs }) => createdAtMs > completeToMs)) return;
  try {
    await readChatMembers(store, { driver, listed }, isGroupSizeKnown === true ? DAY_MS : 0);
  } catch (err) {
    noteChatProblem(accountId, err);
  }
}
