import type { StoreDb } from "../../../store/StoreDb.ts";
import { findReachableChatConversation } from "../list/chatOpenedConversations.ts";
import { buildChatContainerId, isChatContainerActive } from "../store/list/chatContainerStore.ts";
import { hasRequestLimit, syncChatConversation } from "../sync/chatAccountSync.ts";
import type { ChatDriver } from "../sync/chatDriver.ts";
import { isChatAccountQuiet, listChatsWithLineNews, skipLineChatRead } from "../sync/chatLines.ts";
import { noteChatProblem } from "../sync/chatReach.ts";
import { countAllowedDownloads, noteDownload } from "../sync/chatRequestPace.ts";

interface NamedReadOptions {
  readonly isStillOn: () => boolean;
  readonly onStored: () => void;
}

/**
 * Reads only the conversations that an open line named, when that is all there is to know. Returns
 * whether it was. One that is switched off counts as read.
 */
export async function readNamedChats(
  store: StoreDb,
  driver: ChatDriver,
  { isStillOn, onStored }: NamedReadOptions,
): Promise<boolean> {
  const { accountId } = driver;
  const named = listChatsWithLineNews(accountId);
  if (named === undefined) return false;
  const isLimited = hasRequestLimit(driver);
  if (isLimited && named.length > countAllowedDownloads(accountId)) return false;
  try {
    for (const externalId of named) {
      const containerId = buildChatContainerId(accountId, externalId);
      const known = findReachableChatConversation(containerId);
      if (known === undefined) return false;
      if (!isChatContainerActive(store, accountId, containerId)) {
        skipLineChatRead(accountId, containerId);
        continue;
      }
      if (isLimited) noteDownload(accountId);
      const { changed } = await syncChatConversation(store, driver, known.listed, isStillOn);
      if (changed) onStored();
    }
  } catch (err) {
    noteChatProblem(accountId, err);
    return false;
  }
  return isChatAccountQuiet(accountId);
}
