import type { ConfiguredSourceId } from "@airdust/contracts";

const FAILURES_BEFORE_REPORTING = 2;

/** Remembers which local sources keep failing so the window can say so instead of looking current. */
export class SyncHealth {
  private readonly failuresInARow = new Map<ConfiguredSourceId, number>();

  recordSuccess(source: ConfiguredSourceId): void {
    this.failuresInARow.delete(source);
  }

  recordFailure(source: ConfiguredSourceId): void {
    this.failuresInARow.set(source, (this.failuresInARow.get(source) ?? 0) + 1);
  }

  /** Syncs one source, remembers how that went and leaves its error to the caller. */
  async track(source: ConfiguredSourceId, syncSource: () => void | Promise<void>): Promise<void> {
    try {
      await syncSource();
      this.recordSuccess(source);
    } catch (err) {
      this.recordFailure(source);
      throw err;
    }
  }

  /** Sources that failed more than once in a row; a single miss is usually a busy database. */
  failingSources(): ReadonlyArray<ConfiguredSourceId> {
    return [...this.failuresInARow]
      .filter(([, failures]) => failures >= FAILURES_BEFORE_REPORTING)
      .map(([source]) => source);
  }
}
