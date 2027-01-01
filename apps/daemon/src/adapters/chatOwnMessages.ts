import type { MessageToEdit, WrittenText } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/knownFailure";
import { toPlainText } from "@airdust/shared/writtenText";

import { requireChatLength } from "../outbox/chatLength.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  type ChatChangeTarget,
  type ChatChangeWords,
  describeNotDone,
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

const EDITING: ChatChangeWords = {
  sendingIsOff: "Turn on sending to edit messages.",
  notDone: "The message was not changed.",
  mayNotBeDone: "The message may not have been changed. The connection was lost.",
};

const NO_CONNECTION = "There is no connection.";
const READING_TO_SAVE: ChatChangeWords = {
  ...EDITING,
  mayNotBeDone: describeNotDone(EDITING, NO_CONNECTION),
};

/** When the text box does not open, only the reason has to be said. */
const OPENING: ChatChangeWords = { ...EDITING, notDone: "", mayNotBeDone: NO_CONNECTION };

function toNotOwnError(words: ChatChangeWords): Error {
  return new KnownFailure(describeNotDone(words, "Somebody else wrote it."));
}

function findOwnMessage(store: StoreDb, itemId: string, words: ChatChangeWords) {
  const target = findChatChangeTarget(store, itemId, words);
  if (!target.isOwn) throw toNotOwnError(words);
  return target;
}

async function openOwnMessage(store: StoreDb, itemId: string, words: ChatChangeWords) {
  const target = findOwnMessage(store, itemId, words);
  const requireEditable = () => void findOwnMessage(store, itemId, EDITING);
  try {
    const conversation = toConversationRef(target.listed);
    return await target.driver.openForEditing(conversation, target, requireEditable);
  } catch (err) {
    throw toChatChangeError(store, err, words);
  }
}

/** Reads a message of the person from Teams or Slack to edit it. */
export async function readOwnChatMessage(store: StoreDb, itemId: string): Promise<MessageToEdit> {
  return (await openOwnMessage(store, itemId, OPENING)).text;
}

/** Lists what a text says. The name of a person in it can come in late, and changes nothing. */
function describeWritten(written: WrittenText): string {
  const lines = written.map(({ kind, number, spans }) => ({
    kind,
    number,
    spans: spans.map((span) => (span.mentionId === undefined ? span : { ...span, text: "" })),
  }));
  return JSON.stringify(lines);
}

async function saveEdit(
  store: StoreDb,
  itemId: string,
  text: { readonly original: WrittenText; readonly written: WrittenText },
): Promise<void> {
  const { driver, listed } = findOwnMessage(store, itemId, EDITING);
  requireChatLength(driver.accountId, {
    body: toPlainText(text.written),
    written: text.written,
  });
  const opened = await openOwnMessage(store, itemId, READING_TO_SAVE);
  if (describeWritten(opened.text.written) !== describeWritten(text.original)) {
    throw new KnownFailure(describeNotDone(EDITING, "It was changed somewhere else."));
  }
  const message = await opened.send(text.written).catch((err: unknown) => {
    throw toChatChangeError(store, err, EDITING);
  });
  if (message === undefined) return;
  const page = { messages: [message], completeFromMs: Infinity, findDeleted: () => [] };
  if (storeChatThread(store, driver, { listed, page })) store.bumpRevision();
}

/** The newest save of each message that Teams or Slack has not answered yet. */
const newestSaves = new Map<string, Promise<void>>();

/**
 * Gives a message of the person a new text in Teams or Slack, and then here. Two saves of one
 * message go after each other, so the second sees what the first changed.
 */
export async function editOwnChatMessage(...edit: Parameters<typeof saveEdit>): Promise<void> {
  const [, itemId] = edit;
  const earlier = newestSaves.get(itemId) ?? Promise.resolve();
  const save = earlier.catch(() => undefined).then(() => saveEdit(...edit));
  newestSaves.set(itemId, save);
  try {
    await save;
  } finally {
    if (newestSaves.get(itemId) === save) newestSaves.delete(itemId);
  }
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
  if (target.rootExternalId !== undefined || driver.fetchThread === undefined) return nothing;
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
  const target = findOwnMessage(store, itemId, DELETING);
  const { driver, listed, externalId } = target;
  const requireDeletable = () => void findOwnMessage(store, itemId, DELETING);
  try {
    await driver.deleteMessage(toConversationRef(listed), externalId, requireDeletable);
  } catch (err) {
    throw toChatChangeError(store, err, DELETING);
  }
  noteChatMessageDeleted(itemId);
  const page = await readWhatIsLeft(target);
  countDeletedReply(store, itemId);
  if (storeChatThread(store, driver, { listed, page })) store.bumpRevision();
}
