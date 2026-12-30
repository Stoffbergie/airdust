import { readSeen, rememberSeen } from "../store/seenUpTo.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { isChatContainerActive } from "./chatContainerStore.ts";
import { refreshChatMembers } from "./chatPeople.ts";
import { noteChatProblem } from "./chatReach.ts";
import { findUsableConversation, toConversationRef } from "./chatReading.ts";

/** Chats whose people were asked for by name since the start. */
const namedChats = new Set<string>();

/**
 * Asks how far the others in a chat have read, and once who they are. Returns whether this chat
 * tells that at all.
 */
export async function refreshChatSeen(
  store: StoreDb,
  containerId: string,
  onChanged: () => void,
): Promise<boolean> {
  const conversation = findUsableConversation(containerId, store);
  if (conversation === undefined) return readSeen(containerId) !== undefined;
  const { driver, listed } = conversation;
  if (driver.fetchSeen === undefined || listed.container.kind !== "dm") return false;
  try {
    if (!namedChats.has(containerId)) {
      namedChats.add(containerId);
      await refreshChatMembers(store, containerId, onChanged);
    }
    const seen = await driver.fetchSeen(toConversationRef(listed));
    if (seen === undefined) return false;
    if (!isChatContainerActive(store, driver.accountId, containerId)) return false;
    if (rememberSeen(containerId, seen)) onChanged();
    return true;
  } catch (err) {
    return noteChatProblem(driver.accountId, err) !== "refused";
  }
}
