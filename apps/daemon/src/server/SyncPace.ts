const QUIET_PASS_EVERY_MS = 5 * 60_000;
const READER_STAYS_MS = 5 * 60_000;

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
  private lastReaderAtMs = Number.NEGATIVE_INFINITY;

  constructor(options: SyncPaceOptions) {
    this.options = options;
  }

  notePass(): void {
    this.lastPassAtMs = performance.now();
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
    return performance.now() - this.lastPassAtMs > this.options.intervalMs;
  }
}
