// @effect-diagnostics globalDate:off
import { isGroupChat } from "../store/groupChat.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  chatReadUpToMs,
  readAccountChatMetas,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "./chatContainerMeta.ts";
import {
  buildChatContainerId,
  filterEligibleChats,
  isChatContainerActive,
  isChatContainerIncluded,
} from "./chatContainerStore.ts";
import { storeChatPage } from "./chatConversationSync.ts";
import type { ChatDriver, ListedChatConversation } from "./chatDriver.ts";
import { storeNamedListing } from "./chatListingStore.ts";
import { fetchNewMessages, MAX_CATCH_UP_PAGES } from "./chatNewMessages.ts";
import {
  endWaitForChatConversations,
  rememberChatListing,
  wasChatConversationJustOpened,
} from "./chatOpenedConversations.ts";
import {
  type ChatProblemKind,
  classifyChatProblem,
  didProviderAnswer,
  isConnectionLost,
} from "./chatProblem.ts";
import {
  isChatAccountPaused,
  noteChatProblem,
  noteChatReach,
  wasChatAccountLimited,
} from "./chatReach.ts";

/** How long one pass goes on with newly active conversations; the rest follow in the next passes. */
const CHANGED_READ_MS = 10_000;
/** Newly active conversations in one pass while the provider limits how often it may be asked. */
const MAX_CHANGED_WHEN_LIMITED = 8;
/** Failures in a row after which a pass leaves the other newly active conversations for later. */
const MAX_FAILED_IN_A_ROW = 8;
/** Quiet recent conversations looked at again in one pass, for edits, reactions and replies. */
const MAX_RECHECKED_PER_PASS = 3;
const MAX_RECHECKED_WITHOUT_ACTIVITY = 10;
const RECHECK_WINDOW_MS = 7 * 86_400_000;

const checkedAtMs = new Map<string, number>();
const failedLastPass = new Set<string>();
const failedHistoryLastPass = new Set<string>();
const refusedActivity = new Map<string, string>();

/** What one pass over a tenant or workspace did. */
export interface ChatAccountSyncResult {
  readonly changed: boolean;
  readonly problem?: ChatProblemKind | undefined;
}

const NOTHING_READ = { changed: false, completeFromMs: Number.POSITIVE_INFINITY };

function containerIdOf(listed: ListedChatConversation): string {
  return buildChatContainerId(listed.container.accountId, listed.container.externalId);
}

/** Slack allows about 50 downloads a minute, and any account may have asked for a pause before. */
function hasRequestLimit({ source, accountId }: ChatDriver): boolean {
  return source === "slack" || wasChatAccountLimited(accountId);
}

type ChatMetas = ReturnType<typeof readAccountChatMetas>;

function hasNewActivity(metas: ChatMetas, listed: ListedChatConversation): boolean {
  if (listed.activityKey === undefined) return false;
  const containerId = containerIdOf(listed);
  if (refusedActivity.get(containerId) === listed.activityKey) return false;
  return metas.get(containerId)?.activityKey !== listed.activityKey;
}

/** The conversation on screen first, then those with threads left, then by longest ago. */
function recheckOrder(containerId: string): number {
  return wasChatConversationJustOpened(containerId) ? -1 : (checkedAtMs.get(containerId) ?? 0);
}

function isOnScreen(listed: ListedChatConversation): boolean {
  return wasChatConversationJustOpened(containerIdOf(listed));
}

function pickConversationsToDownload(
  metas: ChatMetas,
  conversations: ReadonlyArray<ListedChatConversation>,
  maxChanged: number,
) {
  const changed = conversations
    .filter((listed) => hasNewActivity(metas, listed))
    .sort((a, b) => Number(isOnScreen(b)) - Number(isOnScreen(a)) || b.latestMs - a.latestMs)
    .slice(0, maxChanged);
  const knowsActivity = conversations.some((listed) => listed.activityKey !== undefined);
  const recentSinceMs = Date.now() - RECHECK_WINDOW_MS;
  const rechecked = conversations
    .filter((listed) => !changed.includes(listed))
    .filter(
      (listed) =>
        listed.activityKey === undefined || listed.latestMs > recentSinceMs || isOnScreen(listed),
    )
    .sort((a, b) => recheckOrder(containerIdOf(a)) - recheckOrder(containerIdOf(b)))
    .slice(0, knowsActivity ? MAX_RECHECKED_PER_PASS : MAX_RECHECKED_WITHOUT_ACTIVITY);
  return { changed, rechecked };
}

/** Downloads one conversation again, and returns whether it changed and from when it is complete. */
export async function syncChatConversation(
  store: StoreDb,
  driver: ChatDriver,
  listed: ListedChatConversation,
  isStillOn?: () => boolean,
): Promise<{
  readonly changed: boolean;
  readonly completeFromMs: number;
}> {
  const containerId = containerIdOf(listed);
  const checkStillOn = () =>
    isStillOn?.() !== false &&
    isChatContainerActive(store, listed.container.accountId, containerId);
  if (!checkStillOn()) return NOTHING_READ;
  checkedAtMs.set(containerId, Date.now());
  try {
    const page = await fetchNewMessages(store, driver, listed, checkStillOn);
    if (page === undefined || !checkStillOn()) return NOTHING_READ;
    const changed = storeChatPage(store, driver, { listed, page });
    if (page.hasMoreThreads === true) checkedAtMs.delete(containerId);
    const { completeFromMs } = readChatContainerMeta(store, containerId);
    return { changed, completeFromMs: completeFromMs ?? page.completeFromMs };
  } catch (err) {
    if (classifyChatProblem(err) !== "refused") throw err;
    if (listed.activityKey !== undefined) refusedActivity.set(containerId, listed.activityKey);
    return NOTHING_READ;
  }
}

/**
 * Finds a channel or group whose unread messages reach further back than what was downloaded, so a
 * mention among them is missing. Waits until every conversation has its newest messages.
 */
function findChatWithOlderUnread(
  store: StoreDb,
  accountId: string,
  conversations: ReadonlyArray<ListedChatConversation>,
): ListedChatConversation | undefined {
  const metas = readAccountChatMetas(store, accountId);
  if (conversations.some((listed) => hasNewActivity(metas, listed))) return undefined;
  return conversations.find((listed) => {
    const { container, mayHaveUnreadMention } = listed;
    const containerId = containerIdOf(listed);
    const meta = metas.get(containerId) ?? {};
    const { completeFromMs = 0, unreadSearchedFromMs = 0 } = meta;
    const knownFromMs = Math.max(chatReadUpToMs(meta) ?? Infinity, unreadSearchedFromMs);
    if (completeFromMs <= knownFromMs || mayHaveUnreadMention === false) return false;
    return container.kind === "channel" || isGroupChat(store.db, containerId);
  });
}

/**
 * Downloads messages from before the first page, back to where the person stopped reading. Drops
 * what arrives once the account is switched off.
 */
async function downloadBackToRead(
  store: StoreDb,
  driver: ChatDriver,
  {
    listed,
    isStillOn,
    onStored,
  }: {
    readonly listed: ListedChatConversation;
    readonly isStillOn: () => boolean;
    readonly onStored: () => void;
  },
): Promise<void> {
  const containerId = containerIdOf(listed);
  const { workspaceTeamId } = listed;
  const conversation = { externalId: listed.container.externalId, workspaceTeamId };
  const meta = readChatContainerMeta(store, containerId);
  const readUpToMs = chatReadUpToMs(meta) ?? Infinity;
  let { completeFromMs: fromMs = 0 } = meta;
  try {
    for (let count = 0; count < MAX_CATCH_UP_PAGES && fromMs > readUpToMs; count += 1) {
      const page = await driver.fetchOlderMessages(conversation, { ms: fromMs });
      if (!isStillOn()) return;
      if (storeChatPage(store, driver, { listed, page })) onStored();
      fromMs = Math.min(fromMs, page.completeFromMs);
    }
  } catch (err) {
    const problem = classifyChatProblem(err);
    if (problem !== "refused") failedHistoryLastPass.add(containerId);
    if (problem === "unreachable" && didProviderAnswer(err)) return;
    if (problem !== "refused") throw err;
  }
  updateChatContainerMeta(store, containerId, { unreadSearchedFromMs: fromMs });
}

/** Leaves a conversation that keeps failing out of the next pass, so the ones behind it get a turn. */
async function syncOrSkipConversation(
  store: StoreDb,
  driver: ChatDriver,
  listed: ListedChatConversation,
  isStillOn?: () => boolean,
): ReturnType<typeof syncChatConversation> {
  try {
    return await syncChatConversation(store, driver, listed, isStillOn);
  } catch (err) {
    if (classifyChatProblem(err) !== "unreachable") throw err;
    failedLastPass.add(containerIdOf(listed));
    if (!didProviderAnswer(err)) throw err;
    return NOTHING_READ;
  }
}

interface ChatAccountSyncOptions {
  readonly isStillOn: () => boolean;
  readonly onStored?: (() => void) | undefined;
  /** Called when the newest messages have changed, before older ones are read back. */
  readonly onNewestStored: () => void;
}

interface ChatPassProgress {
  changed: boolean;
  tried: number;
  failed: number;
}

/** Downloads one conversation after the other, until time is up or too many fail in a row. */
async function downloadConversations(
  store: StoreDb,
  driver: ChatDriver,
  conversations: ReadonlyArray<ListedChatConversation>,
  options: Pick<ChatAccountSyncOptions, "isStillOn" | "onStored"> & {
    readonly progress: ChatPassProgress;
    readonly stopAtMs: number;
  },
): Promise<void> {
  const { isStillOn, onStored, progress, stopAtMs } = options;
  let failedInARow = 0;
  for (const listed of conversations) {
    if (!isStillOn() || failedInARow === MAX_FAILED_IN_A_ROW) return;
    const id = containerIdOf(listed);
    if (!isChatContainerIncluded(store, id)) continue;
    const isConvoStillOn = () => isStillOn() && isChatContainerIncluded(store, id);
    const { changed } = await syncOrSkipConversation(store, driver, listed, isConvoStillOn);
    const hasFailed = failedLastPass.has(containerIdOf(listed));
    failedInARow = hasFailed ? failedInARow + 1 : 0;
    progress.tried += 1;
    if (hasFailed) progress.failed += 1;
    if (changed) {
      progress.changed = true;
      onStored?.();
    }
    if (Date.now() > stopAtMs) return;
  }
}

/** An account counts as unreachable once nothing in a pass could be read. */
function describeFailures({ failed, tried }: ChatPassProgress): ChatProblemKind | undefined {
  return failed > 0 && failed === tried ? "unreachable" : undefined;
}

/** Completes the unread messages of one channel. */
async function downloadOlderUnread(
  store: StoreDb,
  driver: ChatDriver,
  options: {
    readonly conversations: ReadonlyArray<ListedChatConversation>;
    readonly isStillOn: () => boolean;
    readonly onStart: () => void;
    readonly onStored: () => void;
  },
): Promise<void> {
  const { isStillOn, onStart, onStored } = options;
  if (!isStillOn()) return;
  const conversations = options.conversations.filter(
    (listed) =>
      !failedHistoryLastPass.delete(containerIdOf(listed)) &&
      isChatContainerIncluded(store, containerIdOf(listed)),
  );
  const behind = findChatWithOlderUnread(store, driver.accountId, conversations);
  if (behind === undefined) return;
  onStart();
  const behindId = containerIdOf(behind);
  await downloadBackToRead(store, driver, {
    listed: behind,
    isStillOn: () => isStillOn() && isChatContainerIncluded(store, behindId),
    onStored,
  });
}

/**
 * Reads what changed in one tenant or workspace and downloads only that. Stops when the account
 * cannot be read, keeps what already arrived, and picks up the rest in the next pass.
 */
export async function syncChatAccount(
  store: StoreDb,
  driver: ChatDriver,
  options: ChatAccountSyncOptions,
): Promise<ChatAccountSyncResult> {
  if (isChatAccountPaused(driver.accountId)) return { changed: false, problem: "rate_limited" };
  const progress: ChatPassProgress = { changed: false, tried: 0, failed: 0 };
  try {
    const listing = await driver.listConversations();
    if (!options.isStillOn()) return { changed: false };
    noteChatReach(driver.accountId, true);
    rememberChatListing(driver, listing.conversations);
    const isAwaited = endWaitForChatConversations(listing.conversations);
    const listingChanged = await storeNamedListing(store, driver, listing, options);
    const hasNewNames = options.isStillOn() && (await listing.correctMessages?.()) === true;
    progress.changed = listingChanged || isAwaited || hasNewNames;
    const { accountId } = driver;
    const eligible = filterEligibleChats(store, accountId, listing.conversations, failedLastPass);
    const isLimited = hasRequestLimit(driver);
    const picked = pickConversationsToDownload(
      readAccountChatMetas(store, driver.accountId),
      eligible,
      isLimited ? MAX_CHANGED_WHEN_LIMITED : Infinity,
    );
    const stopAtMs = isLimited ? Infinity : Date.now() + CHANGED_READ_MS;
    const download = { ...options, progress };
    await downloadConversations(store, driver, picked.changed, { ...download, stopAtMs });
    await downloadConversations(store, driver, picked.rechecked, {
      ...download,
      stopAtMs: Infinity,
    });
    await downloadOlderUnread(store, driver, {
      conversations: eligible,
      isStillOn: options.isStillOn,
      onStart: () => {
        if (progress.changed) options.onNewestStored();
      },
      onStored: () => {
        progress.changed = true;
      },
    });
    return { changed: progress.changed, problem: describeFailures(progress) };
  } catch (err) {
    const answered = didProviderAnswer(err);
    if (options.isStillOn() && (answered || isConnectionLost(err)))
      noteChatReach(driver.accountId, answered);
    return { changed: progress.changed, problem: noteChatProblem(driver.accountId, err) };
  }
}
