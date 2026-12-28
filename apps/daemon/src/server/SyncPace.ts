// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeTimersPromises from "node:timers/promises";

/** How long a reader waits for what changed on this Mac while nobody was looking. */
const READER_WAIT_MS = 5000;
const QUIET_PASS_EVERY_MS = 5 * 60_000;
const READER_STAYS_MS = 5 * 60_000;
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
  /** Something needs each pass, such as an open window or a message that still has to go out. */
  readonly isWatched: () => boolean;
}

/** Reads the sources often while someone looks, and only now and then while nobody does. */
export class SyncPace {
  private readonly options: SyncPaceOptions;
  private lastPassAtMs: number | undefined;
  private hasLeftOutPass = false;
  private catchUp: Promise<void> | undefined;
  private lastReaderAtMs = Number.NEGATIVE_INFINITY;
  private isWindowNew = false;
  private headStart: Promise<void> | undefined;
  private headStartEnd = new AbortController();

  constructor(options: SyncPaceOptions) {
    this.options = options;
  }

  /** A pass started. Readers wait for what it reads on this Mac when that is not up to date yet. */
  notePass(localReads: ReadonlyArray<Promise<void>>): void {
    if (this.hasLeftOutPass || this.headStart !== undefined) {
      const catchUp = Promise.all(localReads).then(() => {
        if (this.catchUp === catchUp) this.catchUp = undefined;
      });
      this.catchUp = catchUp;
    }
    this.lastPassAtMs = performance.now();
    this.hasLeftOutPass = false;
  }

  /** The regular pass did not run, because nobody looks. */
  noteLeftOutPass(): void {
    this.hasLeftOutPass = true;
  }

  /** Resolves once what was left out is read, or when that takes too long. */
  async waitForCatchUp(): Promise<void> {
    if (this.catchUp === undefined) return;
    const giveUp = new AbortController();
    const late = NodeTimersPromises.setTimeout(READER_WAIT_MS, undefined, {
      signal: giveUp.signal,
    }).catch(() => undefined);
    await Promise.race([this.catchUp, late]);
    giveUp.abort();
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

  /** An assistant or a command reads what is on this Mac, so the chats no longer go first. */
  noteReader(): void {
    this.headStartEnd.abort();
    this.lastReaderAtMs = performance.now();
  }

  /** Whether the regular pass has to run now. */
  isPassDue(): boolean {
    const nowMs = performance.now();
    const hasReader = nowMs - this.lastReaderAtMs < READER_STAYS_MS;
    if (hasReader || this.options.isWatched()) return true;
    return this.lastPassAtMs === undefined || nowMs - this.lastPassAtMs >= QUIET_PASS_EVERY_MS;
  }

  /** Whether a window that opens has to be brought up to date. The first pass comes by itself. */
  needsPassForWindow(): boolean {
    if (this.lastPassAtMs === undefined) return false;
    return performance.now() - this.lastPassAtMs >= FRESH_FOR_WINDOW_MS;
  }

  /** Whether passes were left out, so that what is stored may be old. */
  isBehind(): boolean {
    return this.hasLeftOutPass;
  }
}
