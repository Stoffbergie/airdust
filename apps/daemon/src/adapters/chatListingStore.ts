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

interface ChatListingOptions {
  readonly isStillOn: () => boolean;
  readonly onStored?: (() => void) | undefined;
  /** Told about every change at once, so that it also counts when a later one fails. */
  readonly progress: { changed: boolean };
}

/**
 * Stores every conversation the provider lists. Leaves out those listed as they were the last time,
 * when nothing about them changed here since.
 */
async function storeChatListing(
  store: StoreDb,
  driver: ChatDriver,
  listing: ChatListing,
  { isStillOn, progress }: ChatListingOptions,
): Promise<void> {
  const { chatListings } = store;
  if (hideUnlistedChats(store, driver, listing)) progress.changed = true;
  chatListings.forgetChanged();
  const unknown = listing.conversations.filter(
    (listed) => !chatListings.isKnown(containerIdOf(listed), listed),
  );
  const storeUnknown = (listed: ListedChatConversation): void => {
    if (storeListedConversation(store, driver, listed)) progress.changed = true;
    if (isNamed(store, listed)) chatListings.remember(containerIdOf(listed), listed);
  };
  await storeEach(store, unknown, storeUnknown, () => !isStillOn());
}

/** Stores the list step by step, and new names when people without one were found. */
async function storeNamedListing(
  store: StoreDb,
  driver: ChatDriver,
  listing: ChatListing,
  options: ChatListingOptions,
): Promise<void> {
  const { isStillOn, onStored, progress } = options;
  await storeChatListing(store, driver, listing, options);
  if (!isStillOn()) return;
  onStored?.();
  const hasFoundNames = await listing.findNames?.();
  if (hasFoundNames !== true) return;
  if (!isStillOn()) {
    store.chatListings.forgetAll();
    return;
  }
  let hasRenamed = false;
  const rename = (conversation: ListedChatConversation): void => {
    if (!renameListedConversation(store, driver, conversation)) return;
    hasRenamed = true;
    progress.changed = true;
  };
  await storeEach(store, listing.conversations, rename, () => !isStillOn());
  if (hasRenamed && isStillOn()) onStored?.();
}

/** Stores the list, and looks names up in a full pass only. Says whether messages got names. */
export async function storeListingWithNames(
  store: StoreDb,
  driver: ChatDriver,
  listing: ChatListing,
  options: ChatListingOptions & { readonly isFullPass: boolean },
): Promise<boolean> {
  const { findNames, correctMessages } = options.isFullPass ? listing : {};
  await storeNamedListing(store, driver, { ...listing, findNames }, options);
  return options.isStillOn() && (await correctMessages?.()) === true;
}
