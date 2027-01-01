import type { StoreDb } from "../../../store/StoreDb.ts";
import { readChatContainerMeta } from "../list/chatContainerMeta.ts";
import { buildChatContainerId } from "../store/list/chatContainerStore.ts";
import type { ChatDriver, ChatMessagePage, ListedChatConversation } from "../sync/chatDriver.ts";
import { areChatRequestsPaused } from "../sync/chatReach.ts";

/** Pages read to catch up with a conversation after a while away. */
export const MAX_CATCH_UP_PAGES = 5;

/**
 * Fetches the newest messages, and the ones before them until nothing since last time is left out.
 * Returns nothing when it had to stop on the way, so that the gap is found again next time.
 */
export async function fetchNewMessages(
  store: StoreDb,
  driver: ChatDriver,
  listed: ListedChatConversation,
  isStillOn?: () => boolean,
): Promise<ChatMessagePage | undefined> {
  const { workspaceTeamId } = listed;
  const { accountId, externalId } = listed.container;
  const conversation = { externalId, workspaceTeamId };
  const containerId = buildChatContainerId(accountId, externalId);
  const { completeToMs } = readChatContainerMeta(store, containerId);
  const newest = await driver.fetchMessages(conversation);
  const pages = [newest];
  let fromMs = newest.completeFromMs;
  const hasGap = () => Number.isFinite(fromMs) && fromMs > (completeToMs ?? fromMs);
  while (hasGap() && pages.length < MAX_CATCH_UP_PAGES) {
    if (areChatRequestsPaused(accountId) || isStillOn?.() === false) return undefined;
    const page = await driver.fetchOlderMessages(conversation, { ms: fromMs });
    pages.push(page);
    fromMs = Math.min(fromMs, page.completeFromMs);
  }
  return {
    messages: pages.flatMap((page) => page.messages),
    completeFromMs: fromMs,
    hasMoreThreads: newest.hasMoreThreads,
    hasCallNews: pages.some((page) => page.hasCallNews === true),
    startsOver: newest.startsOver,
    findDeleted: (target) => pages.flatMap((page) => page.findDeleted(target)),
    onStored: (target) => pages.forEach((page) => page.onStored?.(target)),
  };
}
