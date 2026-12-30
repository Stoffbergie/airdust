import { readChosenReach, readDefaultNotifyReach } from "../store/chatNotify.ts";
import { sqlAll } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { readChatContainerMeta } from "./chatContainerMeta.ts";
import type { ParsedChatMessage } from "./chatMessage.ts";
import { buildChatMessageId, type ChatMessageTarget } from "./chatMessageStore.ts";

/** Lists the replies for the person that are not stored yet, or were not for them until now. */
export function listArrivingReplies(
  store: StoreDb,
  target: ChatMessageTarget,
  messages: ReadonlyArray<ParsedChatMessage>,
): ReadonlyArray<string> {
  const { notify } = readChatContainerMeta(store, target.containerId);
  const defaultReach = readDefaultNotifyReach(store.db, target.containerId);
  const bringsEverything = readChosenReach(notify, defaultReach) === "everything";
  const ids = messages
    .filter((message) => message.parentExternalId !== undefined)
    .filter((message) => message.isMention || bringsEverything)
    .map((message) => buildChatMessageId(target, message.externalId));
  if (ids.length === 0) return ids;
  const known = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM items
     WHERE (? OR (flags_mask & 16) != 0) AND id IN (SELECT value FROM json_each(?))`,
    bringsEverything ? 1 : 0,
    JSON.stringify(ids),
  ).map((row) => row.id);
  return ids.filter((id) => !known.includes(id));
}
