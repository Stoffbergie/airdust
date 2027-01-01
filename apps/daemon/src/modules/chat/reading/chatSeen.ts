// @effect-diagnostics globalDate:off
import type { StoreDb } from "../../../store/StoreDb.ts";
import { refreshChatMembers } from "../people/chatPeople.ts";
import { isChatContainerActive } from "../store/list/chatContainerStore.ts";
import { rememberSeen } from "../store/messages/seenUpTo.ts";
import { noteChatProblem } from "../sync/chatReach.ts";
import { findUsableConversation, toConversationRef } from "./chatReading.ts";

const NAME_AGAIN_AFTER_MS = 10 * 60_000;
/** When the people of a chat were last asked for by name. */
const namedAtMs = new Map<string, number>();

/**
 * Asks how far the others in a chat have read, and now and then who they are. Returns whether this
 * chat may tell that, also when it cannot be asked right now.
 */
export async function refreshChatSeen(
  store: StoreDb,
  containerId: string,
  onChanged: () => void,
): Promise<boolean> {
  const conversation = findUsableConversation(containerId, store);
  if (conversation === undefined) return true;
  const { driver, listed } = conversation;
  if (driver.fetchSeen === undefined || listed.container.kind !== "dm") return false;
  try {
    if (Date.now() - (namedAtMs.get(containerId) ?? 0) >= NAME_AGAIN_AFTER_MS) {
      namedAtMs.set(containerId, Date.now());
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
