// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeTimersPromises from "node:timers/promises";

import { PresenceWatch } from "../modules/presence/PresenceWatch.ts";
import type { PassNeed } from "./passNeed.ts";

/** How long a reader waits for what changed on this Mac while nobody was looking. */
const READER_WAIT_MS = 5000;
/** How long a pass can wait. A check comes a little sooner than its turn, so none is missed. */
const PASS_EVERY_MS: Record<PassNeed, number> = { every: 0, check: 58_000, rest: 5 * 60_000 };
/** What was read longer ago is old for an assistant. */
const OLD_FOR_READER_MS = 40_000;
/** How long an assistant that asks one thing after another gets each answer without a wait. */
const READER_STAYS_MS = 60_000;
/** A window that opens this soon after a pass can wait for the next one. */
const FRESH_FOR_WINDOW_MS = 3000;
/** The longest that mail, notes and calendar wait for the chats when a window opens. */
const CHATS_FIRST_MS = 2000;
/** Lets the window fetch the news before the daemon is busy with the other sources. */
const SHOW_CHATS_MS = 300;

/** Resolves once news in the chats has reached the window, or when that takes too long. */
async function letChatsGoFirst(chatRefresh: Promise<void>, signal: AbortSignal): Promise<void> {
  const late = NodeTimersPromises.setTimeout(CHATS_FIRST_MS, undefined, { signal });
  await Promise.race([chatRefresh, late]);
  await NodeTimersPromises.setTimeout(SHOW_CHATS_MS, undefined, { signal });
}

interface SyncPaceOptions {
  readonly need: () => PassNeed;
  /** Reads at once what was left out, as someone is at this Mac again or asks for it. */
  readonly catchUp: () => void;
}

/** A pass that reads what was left out, and when it began. */
interface CatchUp {
  readonly finished: Promise<void>;
  readonly fromMs: number;
}

/** Reads the sources often while someone looks, and only now and then while nobody does. */
export class SyncPace {
  private readonly options: SyncPaceOptions;
  private readonly presence: PresenceWatch;
  private lastPassAtMs: number | undefined;
  private hasLeftOutPass = false;
  private catchUp: CatchUp | undefined;
  private lastReaderAtMs = Number.NEGATIVE_INFINITY;
  private isWindowNew = false;
  private headStart: Promise<void> | undefined;
  private headStartEnd = new AbortController();

  constructor(options: SyncPaceOptions) {
    this.options = options;
    this.presence = new PresenceWatch(options.catchUp);
  }

  /** Whether nobody is at this Mac, so that nothing has to be shown or told right away. */
  get isAway(): boolean {
    return this.presence.isAway;
  }

  start(): void {
    this.presence.start();
  }

  stop(): void {
    this.presence.stop();
  }

  /** A pass started. Readers wait for what it reads on this Mac when that is not up to date yet. */
  notePass(localReads: ReadonlyArray<Promise<void>>): void {
    if (this.hasLeftOutPass || this.headStart !== undefined) {
      const finished = Promise.all(localReads).then(() => {
        if (this.catchUp === catchUp) this.catchUp = undefined;
      });
      const catchUp = { finished, fromMs: Date.now() };
      this.catchUp = catchUp;
    }
    this.lastPassAtMs = performance.now();
    this.hasLeftOutPass = false;
  }

  /** The regular pass did not run. While all news is heard of, that only counts after a while. */
  noteLeftOutPass(): void {
    const sinceMs = performance.now() - (this.lastPassAtMs ?? 0);
    if (this.options.need() !== "check" || sinceMs >= OLD_FOR_READER_MS) this.hasLeftOutPass = true;
  }

  /**
   * An assistant or a command reads what is on this Mac, so the chats no longer go first. Returns
   * since when what is stored may be old, when bringing it up to date takes too long.
   */
  async catchUpForReader(): Promise<number | undefined> {
    if (this.hasLeftOutPass) this.options.catchUp();
    this.headStartEnd.abort();
    this.lastReaderAtMs = performance.now();
    return this.waitForCatchUp();
  }

  /** Waits until what was left out is read. When that takes too long, returns when it began. */
  private async waitForCatchUp(): Promise<number | undefined> {
    const { catchUp } = this;
    if (catchUp === undefined) return undefined;
    const giveUp = new AbortController();
    const late = NodeTimersPromises.setTimeout(READER_WAIT_MS, catchUp.fromMs, {
      signal: giveUp.signal,
    }).catch(() => undefined);
    const lateFromMs = await Promise.race([catchUp.finished.then(() => undefined), late]);
    giveUp.abort();
    return lateFromMs;
  }

  /** The pass that a window needs reads the chats before what is on this Mac. */
  noteWindowOpened(): void {
    this.isWindowNew = this.lastPassAtMs === undefined || this.needsPassForWindow();
  }

  /** Resolves when a pass may read what is on this Mac. Each pass waits while the chats go first. */
  waitForLocalTurn(chatRefresh: Promise<void>): Promise<void> {
    if (this.isWindowNew && this.headStart === undefined) {
      this.headStartEnd = new AbortController();
      this.headStart = letChatsGoFirst(chatRefresh, this.headStartEnd.signal)
        .catch(() => undefined)
        .finally(() => (this.headStart = undefined));
    }
    this.isWindowNew = false;
    return this.headStart ?? Promise.resolve();
  }

  /** Whether the regular pass has to run now. */
  isPassDue(): boolean {
    const nowMs = performance.now();
    if (this.lastPassAtMs === undefined) return true;
    if (nowMs - this.lastReaderAtMs < READER_STAYS_MS) return true;
    const sinceMs = nowMs - this.lastPassAtMs;
    return sinceMs >= PASS_EVERY_MS[this.options.need()];
  }

  /** Whether a window that opens has to be brought up to date. The first pass comes by itself. */
  needsPassForWindow(): boolean {
    if (this.lastPassAtMs === undefined) return false;
    return performance.now() - this.lastPassAtMs >= FRESH_FOR_WINDOW_MS;
  }
}
