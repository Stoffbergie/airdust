// @effect-diagnostics globalDate:off
import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  type ReachableChatConversation,
  wasChatConversationJustOpened,
} from "../list/chatOpenedConversations.ts";
import { findUsableConversation, toConversationRef } from "../reading/chatReading.ts";
import { CHAT_SOURCES_SQL } from "../store/chatSourcesSql.ts";
import {
  findNextUnverifiedThreadRoot,
  hasTrimMessagesBefore,
  isAllTrimHistoryPresent,
  isTrimAccountEnabled,
  readTrimEdge,
  removeVerifiedTrimBatch,
  returnFreeSpace,
  type TrimWalk,
} from "../store/messages/chatTrimStore.ts";
import { keepSinceMs, readKeepRange, readKeptFlags } from "../store/messages/keepRange.ts";
import { classifyChatProblem } from "../sync/chatProblem.ts";
import { noteChatProblem } from "../sync/chatReach.ts";

/** As many as one download can bring, so that none of these is removed and read again. */
const ALWAYS_KEPT = 200;
const MIN_KEPT_WHEN_OFF = 50;
const CHECK_AGAIN_MS = 86_400_000;
const FAILURE_BACKOFF_MS = 15 * 60_000;

interface WalkGuard {
  readonly gen: number;
  readonly isOffline: () => boolean;
}

/**
 * Removes re-fetchable chat messages older than the chosen retention window, one page at a time.
 * Teams or Slack is checked first, and nothing in a conversation is removed if a single stored
 * message or thread reply is no longer returned by the provider.
 */
export class ChatTrimmer {
  private readonly checkedAtByChat = new Map<string, number>();
  private walk: TrimWalk | undefined;
  private isRunning = false;
  private generation = 0;

  /** Resets checked conversations after a retention setting changes. */
  restart(): void {
    this.generation += 1;
    this.walk = undefined;
    this.checkedAtByChat.clear();
  }

  /** Performs one bounded verification or removal step if retention allows trimming. */
  async step(store: StoreDb, isOffline: () => boolean = () => false): Promise<void> {
    if (this.isRunning) return;
    returnFreeSpace(store);
    const target = this.prepareStep(store, isOffline);
    if (target === undefined) return;
    const { current, conversation } = target;
    const gen = this.generation;
    this.isRunning = true;
    try {
      const next = await this.takeStep(store, conversation, current, { gen, isOffline });
      if (gen === this.generation) this.walk = next;
    } catch (err) {
      noteChatProblem(conversation.driver.accountId, err);
      this.checkedAtByChat.set(
        current.containerId,
        Date.now() - CHECK_AGAIN_MS + FAILURE_BACKOFF_MS,
      );
      if (gen === this.generation) this.walk = undefined;
    } finally {
      this.isRunning = false;
    }
  }

  private prepareStep(
    store: StoreDb,
    isOffline: () => boolean,
  ): { readonly current: TrimWalk; readonly conversation: ReachableChatConversation } | undefined {
    if (isOffline()) return undefined;
    const nowMs = Date.now();
    const { keepChats } = readKeptFlags(store);
    const sinceMs = keepChats ? keepSinceMs(readKeepRange(store), nowMs) : nowMs;
    if (sinceMs === undefined) {
      this.walk = undefined;
      return undefined;
    }
    this.walk ??= this.findNextWalk(
      store,
      sinceMs,
      nowMs,
      keepChats ? ALWAYS_KEPT : MIN_KEPT_WHEN_OFF,
    );
    if (this.walk === undefined) return undefined;
    const conversation = findUsableConversation(this.walk.containerId, store);
    if (conversation === undefined || !isTrimAccountEnabled(store, this.walk.containerId)) {
      this.walk = undefined;
      return undefined;
    }
    return { current: this.walk, conversation };
  }

  private findNextWalk(
    store: StoreDb,
    sinceMs: number,
    nowMs: number,
    alwaysKept: number,
  ): TrimWalk | undefined {
    const chats = sqlAll<{ readonly id: string }>(
      store.db,
      `SELECT c.id FROM containers c JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
       WHERE a.source IN (${CHAT_SOURCES_SQL}) AND c.is_included = 1
         AND EXISTS (SELECT 1 FROM items i WHERE i.container_id = c.id AND i.created_at < ?)`,
      sinceMs,
    );
    for (const { id } of chats) {
      const isChecked = nowMs - (this.checkedAtByChat.get(id) ?? -Infinity) < CHECK_AGAIN_MS;
      if (isChecked || wasChatConversationJustOpened(id)) continue;
      if (findUsableConversation(id, store) === undefined) continue;
      const edgeMs = readTrimEdge(store, id, sinceMs, alwaysKept);
      if (edgeMs !== undefined && hasTrimMessagesBefore(store, id, edgeMs)) {
        return {
          containerId: id,
          edgeMs,
          fromMs: edgeMs,
          progressMs: Infinity,
          historyChecked: false,
          verifiedIds: new Set(),
          verifiedRootIds: new Set(),
          skippedRootIds: new Set(),
        };
      }
      this.checkedAtByChat.set(id, nowMs);
    }
    return undefined;
  }

  private isWalkStillValid(store: StoreDb, containerId: string, guard: WalkGuard): boolean {
    return (
      guard.gen === this.generation &&
      !guard.isOffline() &&
      !wasChatConversationJustOpened(containerId) &&
      isTrimAccountEnabled(store, containerId)
    );
  }

  private async verifyHistoryStep(
    store: StoreDb,
    conversation: ReachableChatConversation,
    current: TrimWalk,
    guard: WalkGuard,
  ): Promise<TrimWalk | undefined> {
    const page = await conversation.driver.fetchOlderMessages(
      toConversationRef(conversation.listed),
      { ms: current.fromMs },
    );
    if (!this.isWalkStillValid(store, current.containerId, guard)) return undefined;
    if (!isAllTrimHistoryPresent(store, current, page)) {
      this.checkedAtByChat.set(current.containerId, Date.now());
      return undefined;
    }
    if (page.completeFromMs >= current.fromMs) {
      if (page.messages.length > 0 && page.completeFromMs < current.progressMs) {
        return { ...current, progressMs: page.completeFromMs };
      }
      this.checkedAtByChat.set(current.containerId, Date.now());
      return undefined;
    }
    const fromMs = page.completeFromMs;
    if (fromMs > 0 && hasTrimMessagesBefore(store, current.containerId, fromMs)) {
      return { ...current, fromMs, progressMs: fromMs };
    }
    return { ...current, historyChecked: true };
  }

  private async verifyThreadRoot(
    store: StoreDb,
    conversation: ReachableChatConversation,
    current: TrimWalk,
    root: { readonly id: string; readonly external_id: string },
  ): Promise<void> {
    if (conversation.driver.fetchThread === undefined) {
      current.skippedRootIds.add(root.id);
      return;
    }
    let page: Awaited<ReturnType<NonNullable<typeof conversation.driver.fetchThread>>>;
    try {
      page = await conversation.driver.fetchThread(
        toConversationRef(conversation.listed),
        root.external_id,
      );
    } catch (err) {
      if (classifyChatProblem(err) === "refused") {
        current.skippedRootIds.add(root.id);
        return;
      }
      throw err;
    }
    for (const message of page.messages) current.verifiedIds.add(message.externalId);
    const replies = sqlAll<{ readonly external_id: string }>(
      store.db,
      `SELECT external_id FROM items WHERE parent_item_id = ?`,
      root.id,
    );
    const allPresent = replies.every(
      (reply) => reply.external_id !== "" && current.verifiedIds.has(reply.external_id),
    );
    if (allPresent) current.verifiedRootIds.add(root.id);
    else current.skippedRootIds.add(root.id);
  }

  private async takeStep(
    store: StoreDb,
    conversation: ReachableChatConversation,
    current: TrimWalk,
    guard: WalkGuard,
  ): Promise<TrimWalk | undefined> {
    if (!current.historyChecked) {
      return this.verifyHistoryStep(store, conversation, current, guard);
    }
    const nextThread = findNextUnverifiedThreadRoot(store, current);
    if (nextThread !== undefined) {
      await this.verifyThreadRoot(store, conversation, current, nextThread);
      return this.isWalkStillValid(store, current.containerId, guard) ? current : undefined;
    }
    const isFinished = removeVerifiedTrimBatch(store, current);
    if (isFinished) this.checkedAtByChat.set(current.containerId, Date.now());
    return isFinished ? undefined : current;
  }
}
