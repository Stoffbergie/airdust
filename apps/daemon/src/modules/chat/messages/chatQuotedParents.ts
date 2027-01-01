import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { buildChatMessageId, type ChatMessageTarget } from "../store/messages/chatMessageStore.ts";
import type { ParsedChatMessage } from "./chatMessage.ts";

/** Tells of messages whose provider has no threads which thread they are in here. */
export function readQuotedParents(
  store: StoreDb,
  target: ChatMessageTarget,
  messages: ReadonlyArray<ParsedChatMessage>,
): ReadonlyArray<ParsedChatMessage> {
  const ids = messages.map((message) => buildChatMessageId(target, message.externalId));
  const rows = sqlAll<{ readonly external_id: string; readonly parent_external_id: string }>(
    store.db,
    `SELECT i.external_id, root.external_id AS parent_external_id
     FROM items i JOIN items root ON root.id = i.parent_item_id
     WHERE i.id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(ids),
  );
  const parents = new Map(rows.map((row) => [row.external_id, row.parent_external_id]));
  return messages.map((message) => ({
    ...message,
    parentExternalId: message.parentExternalId ?? parents.get(message.externalId),
  }));
}
