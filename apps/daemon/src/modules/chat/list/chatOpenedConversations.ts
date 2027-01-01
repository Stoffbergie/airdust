// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import type { ChatSourceId } from "@airdust/contracts";

import { buildChatContainerId } from "../store/list/chatContainerStore.ts";
import type { ChatDriver, ChatListing, ListedChatConversation } from "../sync/chatDriver.ts";
import { areChatRequestsPaused } from "../sync/chatReach.ts";

const JUST_OPENED_MS = 10 * 60_000;
const FIRST_LISTING_MS = 20_000;
const LOOK_AGAIN_MS = 200;

/** A conversation together with the signed-in account that can read it. */
export interface ReachableChatConversation {
  readonly driver: ChatDriver;
  readonly listed: ListedChatConversation;
}

const reachable = new Map<string, ReachableChatConversation>();
/** By conversation, since when an opened thread waits for it. */
const awaited = new Map<string, number>();
/** By then the list was read, and does not have the conversation. */
const LISTED_WITHIN_MS = 10 * 60_000;
let lastOpened = { containerId: "", atMs: 0 };
let firstListingUntilMs = 0;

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

/** Remembers that a thread was opened in a conversation that cannot be read yet. */
export function awaitChatConversation(containerId: string): void {
  awaited.set(containerId, Date.now());
}

function isWaitFresh(sinceMs = 0): boolean {
  return Date.now() - sinceMs < LISTED_WITHIN_MS;
}

/** Whether an opened thread still waits for this conversation to be listed again. */
export function isChatConversationAwaited(containerId: string): boolean {
  return isWaitFresh(awaited.get(containerId));
}

/** Finds a conversation of an account that a thread opened lately waits for. */
export function findAwaitedChatOf(accountId: string): string | undefined {
  const found = [...awaited].find(
    ([containerId, atMs]) => containerId.startsWith(`${accountId}:`) && isWaitFresh(atMs),
  );
  return found?.[0];
}

/**
 * Whether a thread was waiting for one of these conversations. Each is told only once. What a whole
 * list does not have is not waited for any longer.
 */
export function endWaitForChatConversations(
  accountId: string,
  { conversations, isCut = false, isPartRefused = false }: ChatListing,
): boolean {
  const ended = conversations.filter(({ container }) =>
    awaited.delete(buildChatContainerId(container.accountId, container.externalId)),
  );
  for (const containerId of awaited.keys()) {
    if (!isCut && !isPartRefused && containerId.startsWith(`${accountId}:`))
      awaited.delete(containerId);
  }
  return ended.length > 0;
}

/** Finds a conversation that can be read right now. */
export function findReachableChatConversation(
  containerId: string,
): ReachableChatConversation | undefined {
  return reachable.get(containerId);
}

/** Notes that Airdust just started, so its conversations are listed in a moment. */
export function expectFirstChatListing(): void {
  firstListingUntilMs = performance.now() + FIRST_LISTING_MS;
}

/** Waits for a conversation that is only missing because Airdust just started. */
export async function waitForFirstChatListing(
  containerId: string,
  signal: AbortSignal,
): Promise<void> {
  const isAwaited = () =>
    !reachable.has(containerId) &&
    !signal.aborted &&
    !areChatRequestsPaused(containerId) &&
    performance.now() < firstListingUntilMs;
  while (isAwaited()) await NodeTimersPromises.setTimeout(LOOK_AGAIN_MS);
}

/** Forgets conversations whose sign-ins are gone, either for one source or all. */
export function forgetReachableChatConversations(source?: ChatSourceId): void {
  if (source === undefined) {
    reachable.clear();
    return;
  }
  for (const [id, entry] of reachable) {
    if (entry.listed.container.source === source) reachable.delete(id);
  }
}

/** Remembers which conversation is on screen, so the sync keeps it fresh. */
export function noteChatConversationOpened(containerId: string): void {
  lastOpened = { containerId, atMs: Date.now() };
}

/** Whether this is the conversation the person is most likely still looking at. */
export function wasChatConversationJustOpened(containerId: string): boolean {
  return lastOpened.containerId === containerId && Date.now() - lastOpened.atMs < JUST_OPENED_MS;
}
