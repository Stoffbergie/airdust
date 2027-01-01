import type { DatabaseSync } from "node:sqlite";

import type { ChatBodyBlock } from "@airdust/contracts";

import { sqlGet } from "../../../../store/queryRows.ts";
import { findTopicReader } from "../../../appModules.ts";
import { ChatBodyBuilder, chatBodyToSearchText, chatBodyToText } from "../../messages/chatBody.ts";
import { readPersonNames } from "../people/storedChatPeople.ts";
import { buildChatContainerId } from "./chatContainerStore.ts";

/** A stored conversation with what it is for, as its app wrote that down. */
interface ChatWithTopic {
  readonly id: string;
  readonly account_id: string;
  readonly topic: string;
}

function readChatName(db: DatabaseSync, chatId: string): string | undefined {
  const sql = `SELECT name FROM containers WHERE id = ?`;
  return sqlGet<{ readonly name: string }>(db, sql, chatId)?.name;
}

/** Reads what a conversation is for the way its messages are read, with links and names. */
export function readTopic(db: DatabaseSync, chat: ChatWithTopic): ReadonlyArray<ChatBodyBlock> {
  const { id: chatId, account_id: accountId, topic } = chat;
  if (topic === "") return [];
  const readAppTopic = findTopicReader(accountId);
  if (readAppTopic !== undefined) {
    return readAppTopic({
      accountId,
      text: topic,
      findPersonName: (key) => readPersonNames(db, { accountId, chatId }, [key]).get(key),
      findChatName: (externalId) => readChatName(db, buildChatContainerId(accountId, externalId)),
    });
  }
  const body = new ChatBodyBuilder();
  body.append("text", topic);
  return body.build();
}

/** Reads the same as plain text, for where it stands in one line. */
export function readTopicText(db: DatabaseSync, chat: ChatWithTopic): string {
  return chatBodyToText(readTopic(db, chat));
}

/** Reads what a conversation can be found by in its topic, which is also where its links lead. */
export function readTopicSearchText(db: DatabaseSync, chat: ChatWithTopic): string {
  return chatBodyToSearchText(readTopic(db, chat));
}
