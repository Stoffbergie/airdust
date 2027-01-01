// @effect-diagnostics globalDate:off
import type { StoreDb } from "../../../store/StoreDb.ts";
import { readCallState } from "../../calls/store/incomingCalls.ts";
import type { readAccountChatMetas } from "../list/chatContainerMeta.ts";
import { wasChatConversationJustOpened } from "../list/chatOpenedConversations.ts";
import { buildChatContainerId, isChatContainerIncluded } from "../store/list/chatContainerStore.ts";
import type { ChatListing, ListedChatConversation } from "./chatDriver.ts";
import { hasLineNamedChat, hasOpenChatLine, wasReadOnOpenLine } from "./chatLines.ts";

/** Quiet recent conversations looked at again in one pass, for edits, reactions and replies. */
const MAX_RECHECKED_PER_PASS = 3;
const MAX_RECHECKED_WITHOUT_ACTIVITY = 10;
const RECHECK_WINDOW_MS = 7 * 86_400_000;
/** Opening a conversation reads it anyway, so the ones nobody looks at can wait their turn. */
const RECHECK_EVERY_MS = 60_000;
const RECHECK_WITH_LINE_EVERY_MS = 5 * 60_000;

const checkedAtMs = new Map<string, number>();
const nextRecheckAtMs = new Map<string, number>();
const withMoreThreads = new Set<string>();
const refusedActivity = new Map<string, string>();

/** The id a listed conversation is stored under. */
export function containerIdOf(listed: ListedChatConversation): string {
  return buildChatContainerId(listed.container.accountId, listed.container.externalId);
}

/** Remembers when a conversation was read, so that others get their turn before it. */
export function noteConversationChecked(containerId: string): void {
  refusedActivity.delete(containerId);
  checkedAtMs.set(containerId, Date.now());
}

/** Has the next passes read a conversation again for as long as threads are left in it. */
export function noteThreadsLeft(containerId: string, hasMoreThreads: boolean): void {
  if (!hasMoreThreads) {
    withMoreThreads.delete(containerId);
    return;
  }
  checkedAtMs.delete(containerId);
  withMoreThreads.add(containerId);
}

/** Whether threads are left to read in a conversation of an account. */
export function hasThreadsLeft(store: StoreDb, accountId: string): boolean {
  return [...withMoreThreads].some(
    (id) => id.startsWith(`${accountId}:`) && isChatContainerIncluded(store, id),
  );
}

/** Leaves a conversation the provider refused alone until something new happens in it. */
export function noteRefusedConversation(listed: ListedChatConversation): void {
  if (listed.activityKey !== undefined)
    refusedActivity.set(containerIdOf(listed), listed.activityKey);
}

type ChatMetas = ReturnType<typeof readAccountChatMetas>;

/** Whether something happened in a conversation that was not downloaded yet. */
function hasNewActivity(metas: ChatMetas, listed: ListedChatConversation): boolean {
  const { accountId, externalId } = listed.container;
  if (hasLineNamedChat(accountId, externalId)) return true;
  if (listed.activityKey === undefined) return false;
  const containerId = containerIdOf(listed);
  if (refusedActivity.get(containerId) === listed.activityKey) return false;
  return metas.get(containerId)?.activityKey !== listed.activityKey;
}

/** Whether an account says when something happens in a conversation, in its list or over a line. */
function isNewsKnown({ activityKey, container }: ListedChatConversation): boolean {
  return activityKey !== undefined || wasReadOnOpenLine(container.accountId, container.externalId);
}

/** Whether anything new in these conversations would show, in their list or over a line. */
export function knowsNews(
  store: StoreDb,
  { conversations, mayLackNews = false }: Pick<ChatListing, "conversations" | "mayLackNews">,
): boolean {
  return (
    conversations.length === 0 ||
    (!mayLackNews && conversations.some(({ activityKey }) => activityKey !== undefined)) ||
    conversations.every(
      (listed) => isNewsKnown(listed) || !isChatContainerIncluded(store, containerIdOf(listed)),
    )
  );
}

/** Whether something happened in a conversation that was not read, as it failed or time was up. */
export function hasNewsLeft(
  store: StoreDb,
  metas: ChatMetas,
  conversations: ReadonlyArray<ListedChatConversation>,
): boolean {
  return conversations.some(
    (listed) =>
      hasNewActivity(metas, listed) && isChatContainerIncluded(store, containerIdOf(listed)),
  );
}

/**
 * The conversation on screen first, then those with a call, then those with threads left, then by
 * longest ago.
 */
function recheckOrder(containerId: string): number {
  if (wasChatConversationJustOpened(containerId)) return -2;
  if (readCallState(containerId, Date.now()) !== undefined) return -1;
  return checkedAtMs.get(containerId) ?? 0;
}

function isOnScreen(listed: ListedChatConversation): boolean {
  return wasChatConversationJustOpened(containerIdOf(listed));
}

/**
 * Whether the quiet conversations of an account get a turn in this pass. An open line names the
 * ones with edits and reactions itself.
 */
function takeRecheckTurn(accountId: string): boolean {
  const nowMs = Date.now();
  if (nowMs < (nextRecheckAtMs.get(accountId) ?? 0)) return false;
  const waitMs = hasOpenChatLine(accountId) ? RECHECK_WITH_LINE_EVERY_MS : RECHECK_EVERY_MS;
  nextRecheckAtMs.set(accountId, nowMs + waitMs);
  return true;
}

/**
 * Picks what one pass downloads: everything new, and a few quiet ones for edits and reactions. The
 * activity of WhatsApp says all of that, so nothing quiet is read again there.
 */
export function pickConversationsToDownload(
  metas: ChatMetas,
  conversations: ReadonlyArray<ListedChatConversation>,
  {
    accountId,
    maxChanged,
    isFullPass,
  }: { readonly accountId: string; readonly maxChanged: number; readonly isFullPass: boolean },
) {
  const allChanged = conversations.filter((listed) => hasNewActivity(metas, listed));
  const changedCount = allChanged.length;
  const changed = allChanged
    .sort((a, b) => Number(isOnScreen(b)) - Number(isOnScreen(a)) || b.latestMs - a.latestMs)
    .slice(0, maxChanged);
  if (!isFullPass) return { changed, changedCount, rechecked: [] };
  const knowsActivity = conversations.some((listed) => listed.activityKey !== undefined);
  const isTurnOfQuietOnes = takeRecheckTurn(accountId);
  const canWait = (listed: ListedChatConversation) =>
    isNewsKnown(listed) &&
    (!isOnScreen(listed) || hasOpenChatLine(accountId)) &&
    !withMoreThreads.has(containerIdOf(listed)) &&
    readCallState(containerIdOf(listed), Date.now()) !== "rings" &&
    !hasNewActivity(metas, listed);
  const recentSinceMs = Date.now() - RECHECK_WINDOW_MS;
  const rechecked = conversations
    .filter(({ container }) => container.source !== "whatsapp")
    .filter((listed) => !changed.includes(listed) && (isTurnOfQuietOnes || !canWait(listed)))
    .filter(
      (listed) =>
        listed.activityKey === undefined ||
        listed.latestMs > recentSinceMs ||
        isOnScreen(listed) ||
        withMoreThreads.has(containerIdOf(listed)),
    )
    .sort((a, b) => recheckOrder(containerIdOf(a)) - recheckOrder(containerIdOf(b)))
    .slice(0, knowsActivity ? MAX_RECHECKED_PER_PASS : MAX_RECHECKED_WITHOUT_ACTIVITY);
  return { changed, changedCount, rechecked };
}
