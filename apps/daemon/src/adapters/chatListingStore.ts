import type { StoreDb } from "../store/StoreDb.ts";
import { isUnnamedChat } from "../store/unnamedChat.ts";
import { readChatContainerMeta } from "./chatContainerMeta.ts";
import {
  buildChatContainerId,
  hideLeftChatContainers,
  readStoredChatName,
} from "./chatContainerStore.ts";
import { renameListedConversation, storeListedConversation } from "./chatConversationSync.ts";
import type {
  ChatDriver,
  ChatListing,
  ChatMessagePage,
  ListedChatConversation,
} from "./chatDriver.ts";

/** Pages read to catch up with a conversation after a while away. */
export const MAX_CATCH_UP_PAGES = 5;

function containerIdOf({ container }: ListedChatConversation): string {
  return buildChatContainerId(container.accountId, container.externalId);
}

/** A message in another conversation can tell the name of one without, so that is not final. */
function isNamed(store: StoreDb, listed: ListedChatConversation): boolean {
  const name = readStoredChatName(store, containerIdOf(listed));
  return name !== undefined && !isUnnamedChat(name);
}

/**
 * Stores every conversation the provider lists, and returns whether that changed anything. Leaves
 * out those listed as they were the last time, when nothing about them changed here since.
 */
function storeChatListing(
  store: StoreDb,
  driver: ChatDriver,
  { conversations, isComplete }: ChatListing,
): boolean {
  const { chatListings } = store;
  chatListings.forgetChanged();
  const unknown = conversations.filter(
    (listed) => !chatListings.isKnown(containerIdOf(listed), listed),
  );
  const isChanged = store.transaction(() => {
    const updated = unknown.filter((listed) => storeListedConversation(store, driver, listed));
    const externalIds = conversations.map((listed) => listed.container.externalId);
    const left = isComplete && hideLeftChatContainers(store, driver.accountId, externalIds);
    return updated.length > 0 || left;
  });
  for (const listed of unknown) {
    if (isNamed(store, listed)) chatListings.remember(containerIdOf(listed), listed);
  }
  return isChanged;
}

interface ChatListingOptions {
  readonly isStillOn: () => boolean;
  readonly onStored?: (() => void) | undefined;
}

/** Stores the list at once, and new names when people without one were found. */
export async function storeNamedListing(
  store: StoreDb,
  driver: ChatDriver,
  listing: ChatListing,
  { isStillOn, onStored }: ChatListingOptions,
): Promise<boolean> {
  const listed = storeChatListing(store, driver, listing);
  onStored?.();
  const hasFoundNames = await listing.findNames?.();
  if (hasFoundNames !== true) return listed;
  if (!isStillOn()) {
    store.chatListings.forgetAll();
    return listed;
  }
  const renamed = store.transaction(() =>
    listing.conversations.filter((conversation) =>
      renameListedConversation(store, driver, conversation),
    ),
  );
  if (renamed.length > 0) onStored?.();
  return renamed.length > 0 || listed;
}

/** Fetches the newest messages, and the ones before them until nothing since last time is left out. */
export async function fetchNewMessages(
  store: StoreDb,
  driver: ChatDriver,
  listed: ListedChatConversation,
  isStillOn?: () => boolean,
): Promise<ChatMessagePage> {
  const { workspaceTeamId } = listed;
  const conversation = { externalId: listed.container.externalId, workspaceTeamId };
  const { completeToMs } = readChatContainerMeta(store, containerIdOf(listed));
  const newest = await driver.fetchMessages(conversation);
  const pages = [newest];
  let fromMs = newest.completeFromMs;
  const hasGap = () => Number.isFinite(fromMs) && fromMs > (completeToMs ?? fromMs);
  while (hasGap() && pages.length < MAX_CATCH_UP_PAGES) {
    if (isStillOn?.() === false) break;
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
