// @effect-diagnostics globalDate:off
import { buildChatContainerId } from "./chatContainerStore.ts";
import type { ChatDriver, ListedChatConversation } from "./chatDriver.ts";

const JUST_OPENED_MS = 10 * 60_000;

/** A conversation together with the signed-in account that can read it. */
export interface ReachableChatConversation {
  readonly driver: ChatDriver;
  readonly listed: ListedChatConversation;
}

const reachable = new Map<string, ReachableChatConversation>();
let lastOpened = { containerId: "", atMs: 0 };

/** Remembers how to reach the conversations an account just listed. */
export function rememberChatListing(
  driver: ChatDriver,
  conversations: ReadonlyArray<ListedChatConversation>,
): void {
  for (const listed of conversations) {
    const { accountId, externalId } = listed.container;
    reachable.set(buildChatContainerId(accountId, externalId), { driver, listed });
  }
}

/** Finds a conversation that can be read right now. */
export function findReachableChatConversation(
  containerId: string,
): ReachableChatConversation | undefined {
  return reachable.get(containerId);
}

/** Forgets every conversation, once the sign-ins behind them are gone. */
export function forgetReachableChatConversations(): void {
  reachable.clear();
}

/** Remembers which conversation is on screen, so the sync keeps it fresh. */
export function noteChatConversationOpened(containerId: string): void {
  lastOpened = { containerId, atMs: Date.now() };
}

/** Whether this is the conversation the person is most likely still looking at. */
export function wasChatConversationJustOpened(containerId: string): boolean {
  return lastOpened.containerId === containerId && Date.now() - lastOpened.atMs < JUST_OPENED_MS;
}
