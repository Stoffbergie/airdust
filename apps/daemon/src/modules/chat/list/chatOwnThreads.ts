import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { ParsedChatMessage } from "../messages/chatMessage.ts";
import { SELF_FLAG } from "../store/list/shownInChannel.ts";
import { buildChatMessageId, type ChatMessageTarget } from "../store/messages/chatMessageStore.ts";

/** Reads when the person first wrote in each of these threads, as far as that is stored. */
function readStoredFirstWords(
  store: StoreDb,
  target: ChatMessageTarget,
  threadIds: ReadonlyArray<string>,
): Map<string, number> {
  const itemIds = threadIds.map((threadId) => buildChatMessageId(target, threadId));
  const rows = sqlAll<{ readonly itemId: string; readonly ms: number | null }>(
    store.db,
    `SELECT thread.value AS itemId, (SELECT MIN(created_at) FROM items
       WHERE (id = thread.value OR parent_item_id = thread.value)
         AND (flags_mask & ${String(SELF_FLAG)}) != 0 AND id NOT LIKE 'msg-local-%') AS ms
     FROM json_each(?) thread`,
    JSON.stringify(itemIds),
  );
  const msByItem = new Map(rows.map(({ itemId, ms }) => [itemId, ms ?? Infinity]));
  return new Map(
    threadIds.map((threadId, index) => [threadId, msByItem.get(itemIds[index] ?? "") ?? Infinity]),
  );
}

/** Marks what others wrote in a thread after the person started it or first wrote in it. */
export function markOwnThreadReplies(
  store: StoreDb,
  target: ChatMessageTarget,
  messages: ReadonlyArray<ParsedChatMessage>,
): ReadonlyArray<ParsedChatMessage> {
  const threadIds = [...new Set(messages.flatMap((message) => message.parentExternalId ?? []))];
  if (threadIds.length === 0) return messages;
  const firstWords = readStoredFirstWords(store, target, threadIds);
  const own = messages.filter(({ senderSubjectId }) => target.isSelf(senderSubjectId));
  for (const { externalId, parentExternalId = externalId, createdAtMs } of own) {
    const knownMs = firstWords.get(parentExternalId) ?? Infinity;
    firstWords.set(parentExternalId, Math.min(knownMs, createdAtMs));
  }
  return messages.map((message) => {
    const { parentExternalId = "", createdAtMs, senderSubjectId } = message;
    const isLater = createdAtMs > (firstWords.get(parentExternalId) ?? Infinity);
    return isLater && !target.isSelf(senderSubjectId)
      ? { ...message, isInOwnThread: true }
      : message;
  });
}
