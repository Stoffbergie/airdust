import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { readChatContainerMeta } from "../list/chatContainerMeta.ts";
import { loadOlderChatMessages } from "../reading/chatReading.ts";
import { readSentMs } from "../store/messages/chatQuotes.ts";

const MAX_PAGES_PER_SEARCH = 15;

/** Where a message of a conversation is, after looking for it. */
interface ReachedChatMessage {
  /** "further-back" when much was downloaded and the message is older still. */
  readonly state: "found" | "gone" | "further-back";
  readonly threadParentId: string | null;
}

/**
 * Finds a message of a conversation, and downloads earlier ones until it is there. After a restart
 * Teams goes through what is stored again first, so a page may reach no further back. The id of a
 * message in WhatsApp does not say when it was sent, so that is looked for until the start.
 */
export async function reachChatMessage(
  store: StoreDb,
  containerId: string,
  messageId: string,
): Promise<ReachedChatMessage> {
  const sentMs = readSentMs(messageId.slice(messageId.lastIndexOf(":") + 1));
  for (let page = 0; ; page += 1) {
    const stored = sqlGet<{ readonly parent_item_id: string | null }>(
      store.db,
      `SELECT parent_item_id FROM items WHERE id = ? AND container_id = ?`,
      messageId,
      containerId,
    );
    if (stored !== undefined) return { state: "found", threadParentId: stored.parent_item_id };
    const { completeFromMs = 0 } = readChatContainerMeta(store, containerId);
    const isAllHere = completeFromMs === 0 || sentMs >= completeFromMs;
    if (isAllHere) return { state: "gone", threadParentId: null };
    if (page === MAX_PAGES_PER_SEARCH) return { state: "further-back", threadParentId: null };
    await loadOlderChatMessages(store, containerId);
  }
}
