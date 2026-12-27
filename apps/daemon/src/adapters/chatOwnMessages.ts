import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  type ChatChangeTarget,
  type ChatChangeWords,
  findChatChangeTarget,
  toChatChangeError,
} from "./chatChange.ts";
import { storeChatThread } from "./chatConversationSync.ts";
import { noteChatMessageDeleted } from "./chatDeletedMessages.ts";
import type { ChatMessagePage } from "./chatDriver.ts";
import { countDeletedReply } from "./chatMessageStore.ts";
import { classifyChatProblem } from "./chatProblem.ts";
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

/** Reads what is left of a deleted message and its replies. */
async function readWhatIsLeft(target: ChatChangeTarget): Promise<ChatMessagePage> {
  const { driver, listed, externalId } = target;
  const nothing = { messages: [], completeFromMs: Infinity, findDeleted: () => [externalId] };
  if (target.isReply || driver.fetchThread === undefined) return nothing;
  const onlyPlace = { ...nothing, findDeleted: () => [], deletedStartId: externalId };
  try {
    const thread = await driver.fetchThread(toConversationRef(listed), externalId);
    const start = thread.messages.find((message) => message.externalId === externalId);
    if (start !== undefined && !driver.isSelf(start.senderSubjectId)) return thread;
    const messages = thread.messages.filter((message) => message !== start);
    return messages.length > 0 ? { ...thread, messages, deletedStartId: externalId } : nothing;
  } catch (err) {
    return classifyChatProblem(err) === "refused" ? nothing : onlyPlace;
  }
}

/** Deletes a message of the person in Teams or Slack, and then here. */
export async function deleteOwnChatMessage(store: StoreDb, itemId: string): Promise<void> {
  const target = findChatChangeTarget(store, itemId, DELETING);
  if (!target.isOwn) throw toNotOwnError(DELETING);
  const { driver, listed, externalId } = target;
  try {
    await driver.deleteMessage(toConversationRef(listed), externalId);
  } catch (err) {
    throw toChatChangeError(store, err, DELETING);
  }
  noteChatMessageDeleted(itemId);
  const page = await readWhatIsLeft(target);
  countDeletedReply(store, itemId);
  if (storeChatThread(store, driver, { listed, page })) store.bumpRevision();
}
