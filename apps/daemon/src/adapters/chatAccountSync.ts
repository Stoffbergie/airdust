// @effect-diagnostics globalDate:off
import type { StoreDb } from "../store/StoreDb.ts";
import {
  chatReadUpToMs,
  readAccountChatMetas,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "./chatContainerMeta.ts";
import { buildChatContainerId } from "./chatContainerStore.ts";
import { storeChatPage } from "./chatConversationSync.ts";
import type { ChatDriver, ChatMessagePage, ListedChatConversation } from "./chatDriver.ts";
import { storeNamedListing } from "./chatListingStore.ts";
import {
  endWaitForChatConversations,
  rememberChatListing,
  wasChatConversationJustOpened,
} from "./chatOpenedConversations.ts";
import {
  type ChatProblemKind,
  classifyChatProblem,
  didProviderAnswer,
  readRetryAfterMs,
} from "./chatProblem.ts";

/** How long one pass goes on with newly active conversations; the rest follow in the next passes. */
const CHANGED_READ_MS = 10_000;
/** Newly active conversations in one pass while the provider limits how often it may be asked. */
const MAX_CHANGED_WHEN_LIMITED = 8;
/** Failures in a row after which a pass leaves the other newly active conversations for later. */
const MAX_FAILED_IN_A_ROW = 8;
/** Quiet recent conversations looked at again in one pass, for edits, reactions and replies. */
const MAX_RECHECKED_PER_PASS = 3;
const MAX_RECHECKED_WITHOUT_ACTIVITY = 10;
/** Pages read to catch up with a conversation after a while away. */
const MAX_CATCH_UP_PAGES = 5;
const RECHECK_WINDOW_MS = 7 * 86_400_000;

const checkedAtMs = new Map<string, number>();
const failedLastPass = new Set<string>();
const failedHistoryLastPass = new Set<string>();
const refusedActivity = new Map<string, string>();
const pausedUntilMs = new Map<string, number>();

/** What one pass over a tenant or workspace did. */
export interface ChatAccountSyncResult {
  readonly changed: boolean;
  readonly problem?: ChatProblemKind | undefined;
}

const NOTHING_READ = { changed: false, completeFromMs: Number.POSITIVE_INFINITY };

function containerIdOf(listed: ListedChatConversation): string {
  return buildChatContainerId(listed.container.accountId, listed.container.externalId);
}

/** Whether the provider asked to be left alone for now. */
export function isChatAccountPaused(accountId: string): boolean {
  return Date.now() < (pausedUntilMs.get(accountId) ?? 0);
}

/** Slack allows about 50 downloads a minute, and any account may have asked for a pause before. */
function hasRequestLimit({ source, accountId }: ChatDriver): boolean {
  return source === "slack" || pausedUntilMs.has(accountId);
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

/** Fetches the newest messages, and the ones before them until nothing since last time is left out. */
async function fetchNewMessages(
  store: StoreDb,
  driver: ChatDriver,
  listed: ListedChatConversation,
): Promise<ChatMessagePage> {
  const { workspaceTeamId } = listed;
  const conversation = { externalId: listed.container.externalId, workspaceTeamId };
  const { completeToMs } = readChatContainerMeta(store, containerIdOf(listed));
  const newest = await driver.fetchMessages(conversation);
  const pages = [newest];
  let fromMs = newest.completeFromMs;
  const hasGap = () => Number.isFinite(fromMs) && fromMs > (completeToMs ?? fromMs);
  while (hasGap() && pages.length < MAX_CATCH_UP_PAGES) {
    const page = await driver.fetchOlderMessages(conversation, { ms: fromMs });
    pages.push(page);
    fromMs = Math.min(fromMs, page.completeFromMs);
  }
  return {
    messages: pages.flatMap((page) => page.messages),
    completeFromMs: fromMs,
    hasMoreThreads: newest.hasMoreThreads,
    findDeleted: (target) => pages.flatMap((page) => page.findDeleted(target)),
    onStored: (target) => pages.forEach((page) => page.onStored?.(target)),
  };
}

/** Downloads one conversation again, and returns whether it changed and from when it is complete. */
export async function syncChatConversation(
  store: StoreDb,
  driver: ChatDriver,
  listed: ListedChatConversation,
): Promise<{
  readonly changed: boolean;
  readonly completeFromMs: number;
}> {
  const containerId = containerIdOf(listed);
  checkedAtMs.set(containerId, Date.now());
  try {
    const page = await fetchNewMessages(store, driver, listed);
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

/** Sorts a failed call, and leaves the account alone for as long as its provider asked for. */
export function noteChatProblem(accountId: string, err: unknown): ChatProblemKind {
  const kind = classifyChatProblem(err);
  if (kind === "rate_limited") pausedUntilMs.set(accountId, Date.now() + readRetryAfterMs(err));
  return kind;
}

/**
 * Finds a channel whose unread messages reach further back than what was downloaded, so a mention
 * among them is missing. Waits until every conversation has its newest messages.
 */
function findChannelWithOlderUnread(
  metas: ChatMetas,
  conversations: ReadonlyArray<ListedChatConversation>,
): ListedChatConversation | undefined {
  if (conversations.some((listed) => hasNewActivity(metas, listed))) return undefined;
  return conversations.find((listed) => {
    if (listed.container.kind !== "channel" || listed.mayHaveUnreadMention === false) return false;
    const meta = metas.get(containerIdOf(listed)) ?? {};
    const { completeFromMs = 0, unreadSearchedFromMs = 0 } = meta;
    const isUnreadLeftOut = completeFromMs > (chatReadUpToMs(meta) ?? Infinity);
    return isUnreadLeftOut && completeFromMs > unreadSearchedFromMs;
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
): ReturnType<typeof syncChatConversation> {
  try {
    return await syncChatConversation(store, driver, listed);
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
    const { changed } = await syncOrSkipConversation(store, driver, listed);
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
    (listed) => !failedHistoryLastPass.delete(containerIdOf(listed)),
  );
  const behind = findChannelWithOlderUnread(
    readAccountChatMetas(store, driver.accountId),
    conversations,
  );
  if (behind === undefined) return;
  onStart();
  await downloadBackToRead(store, driver, { listed: behind, isStillOn, onStored });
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
    rememberChatListing(driver, listing.conversations);
    const isAwaited = endWaitForChatConversations(listing.conversations);
    const listingChanged = await storeNamedListing(store, driver, listing, options);
    progress.changed = listingChanged || isAwaited || listing.hasNewNames === true;
    const eligible = listing.conversations.filter(
      (listed) => !failedLastPass.delete(containerIdOf(listed)),
    );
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
    return { changed: progress.changed, problem: noteChatProblem(driver.accountId, err) };
  }
}
