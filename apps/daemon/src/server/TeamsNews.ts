// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import type { ChatSourceId } from "@airdust/contracts";

import { listConnectedChatAccountIds } from "../adapters/chatAccountHealth.ts";
import { buildChatContainerId } from "../adapters/chatContainerStore.ts";
import { addChatLine, noteChatLineNews } from "../adapters/chatLines.ts";
import { findReachableChatConversation } from "../adapters/chatOpenedConversations.ts";
import { areChatRequestsPaused, noteChatProblem } from "../adapters/chatReach.ts";
import { readChatAgain } from "../adapters/chatReading.ts";
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import { listenToTeams } from "../adapters/teams/teamsNews.ts";
import { isTeamsSessionUnlocked } from "../adapters/teams/tokenStore.ts";
import type { StoreDb } from "../store/StoreDb.ts";

/** This file next to the store switches it on. Taking it away switches it off. */
const SWITCH_FILE = "live-teams";
const CHECK_EVERY_MS = 5000;
/** The clock moves on while the Mac sleeps, and no connection survives that. */
const SLEPT_MS = 15_000;
const LONGEST_PAUSE_MS = 5 * 60_000;
/** Teams can tell about a message a moment before it hands it out. */
const LOOK_AGAIN_MS = 300;
/** By then Teams hands out everything, also what a quicker look only got in part. */
const LAST_LOOK_MS = 2000;
/** For what only the list of conversations tells, such as a chat that was read on a phone. */
const READ_LIST_AFTER_MS = 10_000;

interface TeamsNewsOptions {
  readonly store: StoreDb;
  /** Whether someone looks or can be told. */
  readonly wantsNewsAtOnce: () => boolean;
  readonly refreshChat: (sources: ReadonlyArray<ChatSourceId>) => Promise<void>;
  readonly onChatChanged: () => void;
}

/** The connection of one account, or when it is tried again. */
interface AccountLine {
  close: () => void;
  isHeard: () => boolean;
  isOpen: boolean;
  openedAtMs: number;
  failures: number;
  retryAtMs: number;
}

/**
 * Hears from Teams at once when a conversation has news, while someone looks or can be told. The
 * passes leave out an account whose line told nothing, and ask it now and then anyway.
 */
export class TeamsNews {
  private readonly options: TeamsNewsOptions;
  private readonly lines = new Map<string, AccountLine>();
  private readonly reading = new Set<string>();
  private readonly toldWhileReading = new Set<string>();
  private readonly lastLooks = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly listLooks = new Map<string, ReturnType<typeof setTimeout>>();
  private isStopped = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private checkedAtMs = Date.now();

  constructor(options: TeamsNewsOptions) {
    this.options = options;
  }

  start(): void {
    this.timer = setInterval(() => this.check(), CHECK_EVERY_MS).unref();
  }

  stop(): void {
    clearInterval(this.timer);
    this.isStopped = true;
    for (const timer of [...this.listLooks.values(), ...this.lastLooks.values()]) {
      clearTimeout(timer);
    }
    this.keepOnly([]);
  }

  private check(): void {
    const nowMs = Date.now();
    if (nowMs - this.checkedAtMs > SLEPT_MS) this.keepOnly([]);
    this.checkedAtMs = nowMs;
    const accountIds = this.isWanted()
      ? listConnectedChatAccountIds(this.options.store, "teams")
      : [];
    const isLost = (line: AccountLine | undefined) => line?.isOpen === true && !line.isHeard();
    this.keepOnly(accountIds.filter((id) => !isLost(this.lines.get(id))));
    for (const accountId of accountIds) this.openWhenDue(accountId, nowMs);
  }

  private isWanted(): boolean {
    const { wantsNewsAtOnce, store } = this.options;
    if (!isTeamsSessionUnlocked() || areChatRequestsPaused("teams")) return false;
    const switchPath = NodePath.join(NodePath.dirname(store.dbPath), SWITCH_FILE);
    return NodeFS.existsSync(switchPath) && wantsNewsAtOnce();
  }

  private keepOnly(accountIds: ReadonlyArray<string>): void {
    for (const [accountId, line] of this.lines) {
      if (accountIds.includes(accountId)) continue;
      this.lines.delete(accountId);
      line.close();
    }
  }

  private openWhenDue(accountId: string, nowMs: number): void {
    const known = this.lines.get(accountId);
    if (known !== undefined && (known.isOpen || nowMs < known.retryAtMs)) return;
    const line: AccountLine = {
      close: () => undefined,
      isHeard: () => true,
      isOpen: true,
      openedAtMs: nowMs,
      failures: known?.failures ?? 0,
      retryAtMs: 0,
    };
    this.lines.set(accountId, line);
    void this.open(accountId, line);
  }

  private async open(accountId: string, line: AccountLine): Promise<void> {
    const isWanted = () => this.lines.get(accountId) === line;
    const noteLost = () => {
      line.isOpen = false;
      const wasStable = Date.now() - line.openedAtMs > LONGEST_PAUSE_MS;
      line.failures = wasStable ? 1 : line.failures + 1;
      line.retryAtMs = Date.now() + Math.min(LONGEST_PAUSE_MS, CHECK_EVERY_MS * 2 ** line.failures);
    };
    try {
      const { close, isHeard } = await listenToTeams(accountId, {
        onNews: (conversationId) => {
          noteChatLineNews(accountId, { externalId: conversationId, isOnlyThere: true });
          const containerId = buildChatContainerId(accountId, conversationId);
          this.readNowAndSoon(containerId, async () => {
            if (isWanted()) await this.read(accountId, containerId);
          });
        },
        onEvent: () => {
          noteChatLineNews(accountId);
          this.readListSoon(accountId);
        },
        onLost: noteLost,
      });
      if (!isWanted()) {
        close();
        return;
      }
      line.close = close;
      line.isHeard = isHeard;
      addChatLine(accountId, () => isWanted() && line.isOpen && isHeard());
    } catch (err) {
      reportSyncError("teams-news", err);
      noteLost();
    }
  }

  /** The list can tell a moment later than the line, so one that was read meanwhile is too old. */
  private readListSoon(accountId: string): void {
    if (this.isStopped) return;
    clearTimeout(this.listLooks.get(accountId));
    const look = setTimeout(() => {
      this.listLooks.delete(accountId);
      noteChatLineNews(accountId);
      void this.options.refreshChat(["teams"]);
    }, READ_LIST_AFTER_MS);
    this.listLooks.set(accountId, look.unref());
  }

  private readNowAndSoon(containerId: string, read: () => Promise<void>): void {
    void read();
    clearTimeout(this.lastLooks.get(containerId));
    const lastLook = setTimeout(() => {
      this.lastLooks.delete(containerId);
      void read();
    }, LAST_LOOK_MS);
    this.lastLooks.set(containerId, lastLook.unref());
  }

  /** Downloads a conversation, and once more when it had news again meanwhile. */
  private async read(accountId: string, containerId: string): Promise<void> {
    if (this.reading.has(containerId)) {
      this.toldWhileReading.add(containerId);
      return;
    }
    this.reading.add(containerId);
    try {
      do {
        this.toldWhileReading.delete(containerId);
        await this.readUntilChanged(containerId);
      } while (this.toldWhileReading.has(containerId));
    } catch (err) {
      noteChatProblem(accountId, err);
      this.readListSoon(accountId);
    } finally {
      this.reading.delete(containerId);
    }
  }

  /** A conversation that is not known yet comes with a pass, which also finds out who is in it. */
  private async readUntilChanged(containerId: string): Promise<void> {
    const { store, refreshChat, onChatChanged } = this.options;
    if (findReachableChatConversation(containerId) === undefined) {
      await refreshChat(["teams"]);
      return;
    }
    for (const pauseMs of [0, LOOK_AGAIN_MS]) {
      await NodeTimersPromises.setTimeout(pauseMs, undefined, { ref: false });
      const { changed } = await readChatAgain(store, containerId, undefined);
      if (!changed) continue;
      onChatChanged();
      return;
    }
  }
}
