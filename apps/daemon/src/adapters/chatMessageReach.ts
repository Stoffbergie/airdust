import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { readChatContainerMeta } from "./chatContainerMeta.ts";
import { loadOlderChatMessages } from "./chatReading.ts";

const MAX_PAGES_PER_SEARCH = 15;

/** Where a message of a conversation is, after looking for it. */
interface ReachedChatMessage {
  /** "further-back" when much was downloaded and the message is older still. */
  readonly state: "found" | "gone" | "further-back";
  readonly threadParentId: string | null;
}

/** Finds a message of a conversation, and downloads earlier ones until it is there. */
export async function reachChatMessage(
  store: StoreDb,
  containerId: string,
  messageId: string,
): Promise<ReachedChatMessage> {
  const sentMs = Number(messageId.slice(messageId.lastIndexOf(":") + 1));
  for (let page = 0; ; page += 1) {
    const stored = sqlGet<{ readonly parent_item_id: string | null }>(
      store.db,
      `SELECT parent_item_id FROM items WHERE id = ? AND container_id = ?`,
      messageId,
      containerId,
    );
    if (stored !== undefined) return { state: "found", threadParentId: stored.parent_item_id };
    const { completeFromMs = 0 } = readChatContainerMeta(store, containerId);
    if (!(sentMs < completeFromMs)) return { state: "gone", threadParentId: null };
    if (page === MAX_PAGES_PER_SEARCH) return { state: "further-back", threadParentId: null };
    await loadOlderChatMessages(store, containerId);
    if (readChatContainerMeta(store, containerId).completeFromMs === completeFromMs) {
      return { state: "gone", threadParentId: null };
    }
  }
}
