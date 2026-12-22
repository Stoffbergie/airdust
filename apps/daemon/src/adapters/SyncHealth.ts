const FAILURES_BEFORE_REPORTING = 2;

/** Remembers which local sources keep failing so the window can say so instead of looking current. */
export class SyncHealth {
  private readonly failures = new Map<
    string,
    { readonly message: string; readonly count: number }
  >();

  recordSuccess(label: string): void {
    this.failures.delete(label);
  }

  recordFailure(label: string, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    const previous = this.failures.get(label);
    this.failures.set(label, { message, count: (previous?.count ?? 0) + 1 });
    if (previous?.message === message) return;
    const detail = err instanceof Error ? (err.stack ?? message) : message;
    process.stderr.write(`[airdustd] ${label} sync failed: ${detail}\n`);
  }

  /** Labels that failed more than once in a row; a single miss is usually a busy database. */
  failingLabels(): ReadonlyArray<string> {
    return [...this.failures]
      .filter(([, failure]) => failure.count >= FAILURES_BEFORE_REPORTING)
      .map(([label]) => label);
  }
}
