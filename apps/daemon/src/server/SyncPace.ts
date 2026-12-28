// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeTimersPromises from "node:timers/promises";

/** How long a reader waits for what changed on this Mac while nobody was looking. */
const READER_WAIT_MS = 5000;
const QUIET_PASS_EVERY_MS = 5 * 60_000;
const READER_STAYS_MS = 5 * 60_000;
/** A pass that starts a little late was not left out. */
const BEHIND_AFTER_INTERVALS = 1.5;

interface SyncPaceOptions {
  /** How often sources are read while someone looks at them. */
  readonly intervalMs: number;
  /** Something needs each pass, such as an open window or a message that still has to go out. */
  readonly isWatched: () => boolean;
}

/** Reads the sources often while someone looks, and only now and then while nobody does. */
export class SyncPace {
  private readonly options: SyncPaceOptions;
  private lastPassAtMs: number | undefined;
  private catchUp: Promise<void> | undefined;
  private lastReaderAtMs = Number.NEGATIVE_INFINITY;

  constructor(options: SyncPaceOptions) {
    this.options = options;
  }

  /** A pass started. After passes were left out, readers can wait for what it reads on this Mac. */
  notePass(localReads: ReadonlyArray<Promise<void>>): void {
    if (this.isBehind()) {
      const catchUp = Promise.all(localReads).then(() => {
        if (this.catchUp === catchUp) this.catchUp = undefined;
      });
      this.catchUp = catchUp;
    }
    this.lastPassAtMs = performance.now();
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

  /** An assistant or a command read something, and is likely to read more. */
  noteReader(): void {
    this.lastReaderAtMs = performance.now();
  }

  /** Whether the regular pass has to run now. */
  isPassDue(): boolean {
    const nowMs = performance.now();
    const hasReader = nowMs - this.lastReaderAtMs < READER_STAYS_MS;
    if (hasReader || this.options.isWatched()) return true;
    return this.lastPassAtMs === undefined || nowMs - this.lastPassAtMs >= QUIET_PASS_EVERY_MS;
  }

  /** Whether passes were left out, so that what is stored may be old. */
  isBehind(): boolean {
    if (this.lastPassAtMs === undefined) return false;
    return performance.now() - this.lastPassAtMs > this.options.intervalMs * BEHIND_AFTER_INTERVALS;
  }
}
