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
  filterEligibleChats,
  isChatContainerActive,
  isChatContainerIncluded,
} from "./chatContainerStore.ts";
import { storeChatPage } from "./chatConversationSync.ts";
import type { ChatDriver, ChatListing, ListedChatConversation } from "./chatDriver.ts";
import { storeListingWithNames } from "./chatListingStore.ts";
import { noteGroupSize } from "./chatMembers.ts";
import { storeNewestChatPage } from "./chatNewestPage.ts";
import { fetchNewMessages, MAX_CATCH_UP_PAGES } from "./chatNewMessages.ts";
import { endWaitForChatConversations, rememberChatListing } from "./chatOpenedConversations.ts";
import {
  containerIdOf,
  hasNewActivity,
  noteConversationChecked,
  noteRefusedConversation,
  noteThreadsLeft,
  pickConversationsToDownload,
} from "./chatPassPlan.ts";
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
import { planPass } from "./chatRequestPace.ts";

/** How long one pass goes on with one kind of conversations; the rest follow in the next passes. */
const READ_MS = 10_000;
/** Failures in a row after which a pass leaves the other newly active conversations for later. */
const MAX_FAILED_IN_A_ROW = 8;
const failedLastPass = new Set<string>();
const failedHistoryLastPass = new Set<string>();
/** What one pass over a tenant or workspace did. */
export interface ChatAccountSyncResult {
  readonly changed: boolean;
  readonly problem?: ChatProblemKind | undefined;
  /** Whether nothing new was left for the next pass. */
  readonly isComplete?: boolean | undefined;
  /** Whether that is all of the account, and the provider did not refuse to list a part. */
  readonly isWhole?: boolean | undefined;
}

type ChatMetas = ReturnType<typeof readAccountChatMetas>;

const NOTHING_READ = { changed: false, completeFromMs: Number.POSITIVE_INFINITY };

/** Slack allows about 50 downloads a minute, and any account may have asked for a pause before. */
function hasRequestLimit({ source, accountId }: ChatDriver): boolean {
  return source === "slack" || wasChatAccountLimited(accountId);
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
  noteConversationChecked(containerId);
  try {
    const page = await fetchNewMessages(store, driver, listed, checkStillOn);
    if (page === undefined) return NOTHING_READ;
    await noteGroupSize(store, { driver, listed, isStillOn }, page);
    if (!checkStillOn()) return NOTHING_READ;
    const changed = storeNewestChatPage(store, driver, { listed, page });
    const { completeFromMs, sizeWantedFromMs } = readChatContainerMeta(store, containerId);
    noteThreadsLeft(containerId, page.hasMoreThreads === true || sizeWantedFromMs !== undefined);
    return { changed, completeFromMs: completeFromMs ?? page.completeFromMs };
  } catch (err) {
    if (classifyChatProblem(err) !== "refused") throw err;
    noteRefusedConversation(listed);
    noteThreadsLeft(containerId, false);
    return NOTHING_READ;
  }
}

/** Whether something happened in a conversation that was not read, as it failed or time was up. */
function hasNewsLeft(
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
 * Finds a channel or group whose unread messages reach further back than what was downloaded, so a
 * mention among them is missing, or any such chat in WhatsApp, which counts them all. Waits until
 * every conversation has its newest messages.
 */
function findChatWithOlderUnread(
  store: StoreDb,
  metas: ChatMetas,
  conversations: ReadonlyArray<ListedChatConversation>,
): ListedChatConversation | undefined {
  if (hasNewsLeft(store, metas, conversations)) return undefined;
  return conversations.find((listed) => {
    const containerId = containerIdOf(listed);
    const meta = metas.get(containerId) ?? {};
    const { completeFromMs = 0, unreadSearchedFromMs = 0 } = meta;
    const knownFromMs = Math.max(chatReadUpToMs(meta) ?? Infinity, unreadSearchedFromMs);
    if (completeFromMs <= knownFromMs || listed.mayHaveUnreadMention === false) return false;
    const { kind, source } = listed.container;
    const canHide =
      kind === "channel" || source === "whatsapp" || isGroupChat(store.db, containerId);
    return canHide && isChatContainerIncluded(store, containerId);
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
    readonly onDownload?: () => void;
  },
): Promise<void> {
  const { isStillOn, onStored, progress, stopAtMs, onDownload } = options;
  let failedInARow = 0;
  for (const listed of conversations) {
    if (!isStillOn() || failedInARow === MAX_FAILED_IN_A_ROW) return;
    const id = containerIdOf(listed);
    if (!isChatContainerIncluded(store, id)) continue;
    const isConvoStillOn = () => isStillOn() && isChatContainerIncluded(store, id);
    onDownload?.();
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

/** Says how a pass went. Without any word of activity it cannot tell whether something was left. */
function describePass(
  store: StoreDb,
  metas: ChatMetas,
  listing: ChatListing,
  progress: ChatPassProgress,
): ChatAccountSyncResult {
  const { conversations, isCut = false, isPartRefused = false, mayLackNews = false } = listing;
  const isKnown = ({ activityKey }: ListedChatConversation) => activityKey !== undefined;
  const isNewsKnown = (listed: ListedChatConversation) =>
    isKnown(listed) || !isChatContainerIncluded(store, containerIdOf(listed));
  const canTell =
    conversations.length === 0 ||
    (mayLackNews ? conversations.every(isNewsKnown) : conversations.some(isKnown));
  const isComplete =
    !isCut && canTell && progress.failed === 0 && !hasNewsLeft(store, metas, conversations);
  const problem = describeFailures(progress);
  return { changed: progress.changed, problem, isComplete, isWhole: isComplete && !isPartRefused };
}

/** Completes the unread messages of one channel. */
async function downloadOlderUnread(
  store: StoreDb,
  driver: ChatDriver,
  options: {
    readonly metas: ChatMetas;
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
  const behind = findChatWithOlderUnread(store, options.metas, conversations);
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
    const { accountId } = driver;
    const isLimited = hasRequestLimit(driver);
    const plan = planPass(accountId, isLimited, listing.newsKey);
    if (plan.hasNoNews && !isAwaited) {
      return { changed: false, isComplete: true, isWhole: listing.isPartRefused !== true };
    }
    const { isFullPass, onDownload } = plan;
    const pass = { ...options, progress, isFullPass };
    progress.changed = isAwaited;
    if (await storeListingWithNames(store, driver, listing, pass)) progress.changed = true;
    const eligible = filterEligibleChats(store, accountId, listing.conversations, failedLastPass);
    const known = readAccountChatMetas(store, accountId);
    const picked = pickConversationsToDownload(known, eligible, { accountId, ...plan });
    const stopAtMs = isLimited ? Infinity : Date.now() + READ_MS;
    await downloadConversations(store, driver, picked.changed, {
      ...pass,
      stopAtMs,
      onDownload,
    });
    await downloadConversations(store, driver, picked.rechecked, {
      ...pass,
      stopAtMs: Date.now() + plan.recheckMs,
    });
    const metas = readAccountChatMetas(store, accountId);
    await downloadOlderUnread(store, driver, {
      metas,
      conversations: isFullPass ? eligible : [],
      isStillOn: options.isStillOn,
      onStart: () => {
        if (progress.changed) options.onNewestStored();
      },
      onStored: () => {
        progress.changed = true;
      },
    });
    return plan.finish(describePass(store, metas, listing, progress));
  } catch (err) {
    const answered = didProviderAnswer(err);
    if (options.isStillOn() && (answered || isConnectionLost(err)))
      noteChatReach(driver.accountId, answered);
    return { changed: progress.changed, problem: noteChatProblem(driver.accountId, err) };
  }
}
