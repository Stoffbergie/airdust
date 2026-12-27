import type { StoreDb } from "../store/StoreDb.ts";
import { isUnnamedChat } from "../store/unnamedChat.ts";
import { repairLegacyBroadcastMentions } from "./chatBroadcastRepair.ts";
import {
  buildChatContainerId,
  hideLeftChatContainers,
  readStoredChatName,
} from "./chatContainerStore.ts";
import { renameListedConversation, storeListedConversation } from "./chatConversationSync.ts";
import type { ChatDriver, ChatListing, ListedChatConversation } from "./chatDriver.ts";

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
  { conversations, isComplete, protectedExternalIds }: ChatListing,
): boolean {
  const { chatListings } = store;
  chatListings.forgetChanged();
  const unknown = conversations.filter(
    (listed) => !chatListings.isKnown(containerIdOf(listed), listed),
  );
  const isChanged = store.transaction(() => {
    const updated = unknown.filter((listed) => storeListedConversation(store, driver, listed));
    const externalIds = [
      ...conversations.map((listed) => listed.container.externalId),
      ...(protectedExternalIds ?? []),
    ];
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
  const repaired = repairLegacyBroadcastMentions(store, driver);
  const listed = storeChatListing(store, driver, listing) || repaired;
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
