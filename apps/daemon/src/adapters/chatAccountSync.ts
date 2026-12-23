// @effect-diagnostics globalDate:off
import type { StoreDb } from "../store/StoreDb.ts";
import { readChatContainerMeta } from "./chatContainerMeta.ts";
import { buildChatContainerId, hideLeftChatContainers } from "./chatContainerStore.ts";
import { storeChatPage, storeListedConversation } from "./chatConversationSync.ts";
import type {
  ChatDriver,
  ChatListing,
  ChatMessagePage,
  ListedChatConversation,
} from "./chatDriver.ts";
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

/** Newly active conversations downloaded in one pass; the rest follow in the next passes. */
const MAX_CHANGED_PER_PASS = 8;
/** Quiet recent conversations looked at again in one pass, for edits, reactions and replies. */
const MAX_RECHECKED_PER_PASS = 3;
const MAX_RECHECKED_WITHOUT_ACTIVITY = 10;
/** Pages read to catch up with a conversation after a while away. */
const MAX_CATCH_UP_PAGES = 5;
const RECHECK_WINDOW_MS = 7 * 86_400_000;

const checkedAtMs = new Map<string, number>();
const failedLastPass = new Set<string>();
const refusedActivity = new Map<string, string>();
const pausedUntilMs = new Map<string, number>();

/** What one pass over a tenant or workspace did. */
export interface ChatAccountSyncResult {
  readonly changed: boolean;
  readonly conversations: number;
  readonly messages: number;
  readonly warnings: ReadonlyArray<string>;
  readonly problem?: { readonly kind: ChatProblemKind; readonly message: string } | undefined;
}

const NOTHING_SYNCED: ChatAccountSyncResult = {
  changed: false,
  conversations: 0,
  messages: 0,
  warnings: [],
};

const NOTHING_READ = { changed: false, messages: 0, completeFromMs: Number.POSITIVE_INFINITY };

function containerIdOf(listed: ListedChatConversation): string {
  return buildChatContainerId(listed.container.accountId, listed.container.externalId);
}

/** Whether the provider asked to be left alone for now. */
export function isChatAccountPaused(accountId: string): boolean {
  return Date.now() < (pausedUntilMs.get(accountId) ?? 0);
}

function hasNewActivity(store: StoreDb, listed: ListedChatConversation): boolean {
  if (listed.activityKey === undefined) return false;
  const containerId = containerIdOf(listed);
  if (refusedActivity.get(containerId) === listed.activityKey) return false;
  return readChatContainerMeta(store, containerId).activityKey !== listed.activityKey;
}

/** The conversation on screen first, then those with threads left, then by longest ago. */
function recheckOrder(containerId: string): number {
  return wasChatConversationJustOpened(containerId) ? -1 : (checkedAtMs.get(containerId) ?? 0);
}

function pickConversationsToDownload(
  store: StoreDb,
  conversations: ReadonlyArray<ListedChatConversation>,
): ReadonlyArray<ListedChatConversation> {
  const changed = conversations
    .filter((listed) => hasNewActivity(store, listed))
    .sort((a, b) => b.latestMs - a.latestMs)
    .slice(0, MAX_CHANGED_PER_PASS);
  const knowsActivity = conversations.some((listed) => listed.activityKey !== undefined);
  const recentSinceMs = Date.now() - RECHECK_WINDOW_MS;
  const rechecked = conversations
    .filter((listed) => !changed.includes(listed))
    .filter(
      (listed) =>
        listed.activityKey === undefined ||
        listed.latestMs > recentSinceMs ||
        wasChatConversationJustOpened(containerIdOf(listed)),
    )
    .sort((a, b) => recheckOrder(containerIdOf(a)) - recheckOrder(containerIdOf(b)))
    .slice(0, knowsActivity ? MAX_RECHECKED_PER_PASS : MAX_RECHECKED_WITHOUT_ACTIVITY);
  return [...changed, ...rechecked];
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

/** Downloads one conversation again, and returns whether it changed and how much was read. */
export async function syncChatConversation(
  store: StoreDb,
  driver: ChatDriver,
  listed: ListedChatConversation,
): Promise<{
  readonly changed: boolean;
  readonly messages: number;
  readonly completeFromMs: number;
}> {
  const containerId = containerIdOf(listed);
  checkedAtMs.set(containerId, Date.now());
  try {
    const page = await fetchNewMessages(store, driver, listed);
    const changed = storeChatPage(store, driver, { listed, page });
    if (page.hasMoreThreads === true) checkedAtMs.delete(containerId);
    const { completeFromMs } = readChatContainerMeta(store, containerId);
    return {
      changed,
      messages: page.messages.length,
      completeFromMs: completeFromMs ?? page.completeFromMs,
    };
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

function readProblem(accountId: string, err: unknown): ChatAccountSyncResult["problem"] {
  const kind = noteChatProblem(accountId, err);
  return { kind, message: err instanceof Error ? err.message : "Chat sync failed." };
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

function storeListing(store: StoreDb, driver: ChatDriver, listing: ChatListing): boolean {
  return store.transaction(() => {
    const updated = listing.conversations.filter((listed) =>
      storeListedConversation(store, driver, listed),
    );
    const externalIds = listing.conversations.map((listed) => listed.container.externalId);
    const left = listing.isComplete && hideLeftChatContainers(store, driver.accountId, externalIds);
    return updated.length > 0 || left;
  });
}

/**
 * Reads what changed in one tenant or workspace and downloads only that. Stops when the account
 * cannot be read, keeps what already arrived, and picks up the rest in the next pass.
 */
export async function syncChatAccount(
  store: StoreDb,
  driver: ChatDriver,
  options: { readonly isStillOn: () => boolean },
): Promise<ChatAccountSyncResult> {
  if (isChatAccountPaused(driver.accountId)) {
    const message = "Asked to wait before reading more.";
    return { ...NOTHING_SYNCED, problem: { kind: "rate_limited", message } };
  }
  let result = NOTHING_SYNCED;
  try {
    const listing = await driver.listConversations();
    rememberChatListing(driver, listing.conversations);
    const isAwaited = endWaitForChatConversations(listing.conversations);
    result = {
      ...result,
      changed: storeListing(store, driver, listing) || isAwaited || listing.hasNewNames === true,
      conversations: listing.conversations.length,
      warnings: listing.warnings,
    };
    const eligible = listing.conversations.filter(
      (listed) => !failedLastPass.delete(containerIdOf(listed)),
    );
    const picked = pickConversationsToDownload(store, eligible);
    let failed = 0;
    for (const listed of picked) {
      if (!options.isStillOn()) break;
      const downloaded = await syncOrSkipConversation(store, driver, listed);
      if (failedLastPass.has(containerIdOf(listed))) failed += 1;
      result = {
        ...result,
        changed: result.changed || downloaded.changed,
        messages: result.messages + downloaded.messages,
      };
    }
    if (failed === 0 || failed < picked.length) return result;
    const message = "No conversation could be read.";
    return { ...result, problem: { kind: "unreachable", message } };
  } catch (err) {
    return { ...result, problem: readProblem(driver.accountId, err) };
  }
}
