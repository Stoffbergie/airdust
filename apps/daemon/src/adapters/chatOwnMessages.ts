import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type ChatChangeWords, findChatChangeTarget, toChatChangeError } from "./chatChange.ts";
import { storeChatThread } from "./chatConversationSync.ts";
import { countDeletedReply } from "./chatMessageStore.ts";
import { toConversationRef } from "./chatReading.ts";

const DELETING: ChatChangeWords = {
  sendingIsOff: "Turn on sending to delete messages.",
  notDone: "The message was not deleted.",
  mayNotBeDone: "The message may not have been deleted. The connection was lost.",
};

function toNotOwnError(words: ChatChangeWords): Error {
  return new Error(`${words.notDone} Somebody else wrote it.`);
}

/** Deletes a message of the person in the sample data, which has no Teams or Slack behind it. */
export function deleteOwnSampleMessage(store: StoreDb, itemId: string): void {
  const own = sqlGet(
    store.db,
    `SELECT id FROM items WHERE id = ? AND (flags_mask & 8) != 0`,
    itemId,
  );
  if (own === undefined) throw toNotOwnError(DELETING);
  store.deleteItem(itemId);
}

/** Deletes a message of the person in Teams or Slack, and then here. */
export async function deleteOwnChatMessage(store: StoreDb, itemId: string): Promise<void> {
  const target = findChatChangeTarget(store, itemId, DELETING);
  if (!target.isOwn) throw toNotOwnError(DELETING);
  const { driver, listed, externalId } = target;
  const conversation = toConversationRef(listed);
  try {
    await driver.deleteMessage(conversation, externalId);
  } catch (err) {
    throw toChatChangeError(store, err, DELETING);
  }
  const keptThread = target.hasReplies
    ? await driver.fetchThread?.(conversation, externalId).catch(() => undefined)
    : undefined;
  countDeletedReply(store, itemId);
  const page = keptThread ?? {
    messages: [],
    completeFromMs: Infinity,
    findDeleted: () => [externalId],
  };
  if (storeChatThread(store, driver, { listed, page })) store.bumpRevision();
}
