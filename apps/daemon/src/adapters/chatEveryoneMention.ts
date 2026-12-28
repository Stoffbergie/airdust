import { hasChosenReach } from "../store/chatNotify.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { readChatContainerMeta } from "./chatContainerMeta.ts";
import { dropDeletedMessages } from "./chatDeletedMessages.ts";
import type { ParsedChatMessage } from "./chatMessage.ts";
import type { ChatMessageTarget } from "./chatMessageStore.ts";

/**
 * Whether a message to everyone counts as a mention here. In a chat muted in Teams or Slack only
 * their name does, unless they chose in Airdust what comes in.
 */
export function isEveryoneMentionHeard(store: StoreDb, containerId: string): boolean {
  const { providerMuted, notify } = readChatContainerMeta(store, containerId);
  if (providerMuted !== true) return true;
  if (notify === undefined || notify.reach === "nothing") return false;
  return hasChosenReach(notify);
}

/** Reads what was downloaded. A message to everyone mentions the person too, where that counts. */
export function readArrivedMessages(
  store: StoreDb,
  target: ChatMessageTarget,
  downloaded: ReadonlyArray<ParsedChatMessage>,
): ReadonlyArray<ParsedChatMessage> {
  const messages = dropDeletedMessages(target, downloaded);
  if (!isEveryoneMentionHeard(store, target.containerId)) return messages;
  return messages.map((message) =>
    message.isForEveryone === true ? { ...message, isMention: true } : message,
  );
}
