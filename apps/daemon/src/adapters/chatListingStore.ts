import type { StoreDb } from "../store/StoreDb.ts";
import { isUnnamedChat } from "../store/unnamedChat.ts";
import {
  buildChatContainerId,
  hideLeftChatContainers,
  readStoredChatName,
} from "./chatContainerStore.ts";
import { renameListedConversation, storeListedConversation } from "./chatConversationSync.ts";
import type { ChatDriver, ChatListing, ListedChatConversation } from "./chatDriver.ts";
import { inSteps, runSteps } from "./storeSteps.ts";

function containerIdOf({ container }: ListedChatConversation): string {
  return buildChatContainerId(container.accountId, container.externalId);
}

/** A message in another conversation can tell the name of one without, so that is not final. */
function isNamed(store: StoreDb, listed: ListedChatConversation): boolean {
  const name = readStoredChatName(store, containerIdOf(listed));
  return name !== undefined && !isUnnamedChat(name);
}

/** Takes away the conversations that a complete list leaves out. */
function hideUnlistedChats(
  store: StoreDb,
  driver: ChatDriver,
  { conversations, isComplete, protectedExternalIds = [] }: ChatListing,
): boolean {
  if (!isComplete) return false;
  const listedIds = conversations.map((listed) => listed.container.externalId);
  return store.transaction(() =>
    hideLeftChatContainers(store, driver.accountId, [...listedIds, ...protectedExternalIds]),
  );
}

/** Goes through a list in steps. One that is not finished is stored again as a whole next time. */
async function storeEach(
  store: StoreDb,
  conversations: ReadonlyArray<ListedChatConversation>,
  handle: (listed: ListedChatConversation) => void,
  shouldStop: () => boolean,
): Promise<void> {
  let isFinished = false;
  try {
    await runSteps(inSteps(store, conversations, handle), shouldStop);
    isFinished = !shouldStop();
  } finally {
    if (!isFinished) store.chatListings.forgetAll();
  }
}

/**
 * Stores every conversation the provider lists, and returns whether that changed anything. Leaves
 * out those listed as they were the last time, when nothing about them changed here since.
 */
async function storeChatListing(
  store: StoreDb,
  driver: ChatDriver,
  listing: ChatListing,
  shouldStop: () => boolean,
): Promise<boolean> {
  const { chatListings } = store;
  let isChanged = hideUnlistedChats(store, driver, listing);
  chatListings.forgetChanged();
  const storeUnknown = (listed: ListedChatConversation): void => {
    const containerId = containerIdOf(listed);
    if (chatListings.isKnown(containerId, listed)) return;
    if (storeListedConversation(store, driver, listed)) isChanged = true;
    if (isNamed(store, listed)) chatListings.remember(containerId, listed);
  };
  await storeEach(store, listing.conversations, storeUnknown, shouldStop);
  return isChanged;
}

interface ChatListingOptions {
  readonly isStillOn: () => boolean;
  readonly onStored?: (() => void) | undefined;
}

/** Stores the list step by step, and new names when people without one were found. */
export async function storeNamedListing(
  store: StoreDb,
  driver: ChatDriver,
  listing: ChatListing,
  { isStillOn, onStored }: ChatListingOptions,
): Promise<boolean> {
  const shouldStop = () => !isStillOn();
  const listed = await storeChatListing(store, driver, listing, shouldStop);
  onStored?.();
  if (shouldStop()) return listed;
  const hasFoundNames = await listing.findNames?.();
  if (hasFoundNames !== true) return listed;
  if (!isStillOn()) {
    store.chatListings.forgetAll();
    return listed;
  }
  let hasRenamed = false;
  const rename = (conversation: ListedChatConversation): void => {
    if (renameListedConversation(store, driver, conversation)) hasRenamed = true;
  };
  await storeEach(store, listing.conversations, rename, shouldStop);
  if (hasRenamed) onStored?.();
  return hasRenamed || listed;
}
