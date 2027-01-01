// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { StoreDb } from "../../../store/StoreDb.ts";
import { querySourceConfigs } from "../../agents/store/drafts/AgentDraftQueries.ts";
import { readConnectedAtMs } from "../../inbox/chatInboxProjection.ts";
import { readArrivedMessages } from "../messages/chatEveryoneMention.ts";
import { buildChatMessageId, type ChatMessageTarget } from "../store/messages/chatMessageStore.ts";
import { isOwnReactionSettling } from "../store/messages/storedReactions.ts";
import { buildTarget, nameFromStoredMessages, storeChatPage } from "./chatConversationSync.ts";
import type { ChatDriver, ChatMessagePage, ListedChatConversation } from "./chatDriver.ts";

interface NewestPage {
  readonly listed: ListedChatConversation;
  readonly page: ChatMessagePage;
}

/** Covers everything that decides what storing a page does, except what is stored of its chat. */
function fingerprintPage(
  store: StoreDb,
  target: ChatMessageTarget,
  { listed, page }: NewestPage,
): string {
  const messages = readArrivedMessages(store, target, page.messages);
  const deletedIds = page.findDeleted(target);
  const settlingIds = [...messages.map(({ externalId }) => externalId), ...deletedIds].filter(
    (externalId) => isOwnReactionSettling(buildChatMessageId(target, externalId)),
  );
  const arrived = { ...page, messages, deletedIds, settlingIds };
  const settings = querySourceConfigs(store.db)[target.source];
  const connectedAtMs = readConnectedAtMs(store, target.source);
  return NodeCrypto.createHash("sha256")
    .update(
      JSON.stringify({ listed, name: target.containerName, arrived, settings, connectedAtMs }),
    )
    .digest("hex");
}

/**
 * Stores the newest messages of a conversation, and returns whether it changed. Skips a page that
 * changed nothing the last time when nothing was stored about the conversation since.
 */
export function storeNewestChatPage(
  store: StoreDb,
  driver: ChatDriver,
  newest: NewestPage,
): boolean {
  const { chatListings } = store;
  const { listed, page } = newest;
  const target = buildTarget(driver, nameFromStoredMessages(store, driver, listed));
  const fingerprint = fingerprintPage(store, target, newest);
  chatListings.forgetChanged();
  if (chatListings.isPageKnown(target.containerId, fingerprint)) {
    page.onStored?.(target);
    return page.hasCallNews === true;
  }
  const isChanged = storeChatPage(store, driver, newest);
  chatListings.forgetChanged();
  if (!isChanged) chatListings.rememberPage(target.containerId, fingerprint);
  return isChanged || page.hasCallNews === true;
}
