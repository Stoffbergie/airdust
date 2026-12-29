// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeFS from "node:fs";

import { reportSyncError } from "../adapters/syncAllProviders.ts";
import { readDatabaseStamp } from "../adapters/unchangedSource.ts";

/** Lets an app finish what it writes in one go, such as a message and the chat it is in. */
const SETTLE_MS = 150;
const MIN_REST_MS = 1000;
/** Reading takes a twentieth of the time at most while an app goes on writing. */
const REST_PER_READ_MS = 20;

/** An app on this Mac, where it keeps its things, and how Airdust reads them again. */
export interface LocalSource {
  readonly name: string;
  readonly listDatabases: () => ReadonlyArray<string>;
  readonly read: () => Promise<void>;
}

/** Watches the databases of one app and reads them again soon after it wrote to them. */
class LocalSourceNews {
  private readonly source: LocalSource;
  private readonly isWanted: () => boolean;
  private readonly watchers = new Map<string, NodeFS.FSWatcher>();
  private databases: ReadonlyArray<string> = [];
  private readStamp = "";
  private timer: ReturnType<typeof setTimeout> | undefined;
  private isReading = false;
  private restUntilMs = 0;

  constructor(source: LocalSource, isWanted: () => boolean) {
    this.source = source;
    this.isWanted = isWanted;
  }

  /**
   * Watches the files there are now, and reads what was written before that. SQLite writes to a
   * file of its own beside each database.
   */
  follow(): void {
    try {
      this.databases = this.source.listDatabases();
    } catch (err) {
      reportSyncError(`${this.source.name}-watch`, err);
      return;
    }
    const paths = new Set(this.databases.flatMap((path) => [path, `${path}-wal`]));
    for (const path of this.watchers.keys()) if (!paths.has(path)) this.unwatch(path);
    for (const path of paths) this.watch(path);
  }

  stop(): void {
    clearTimeout(this.timer);
    for (const path of this.watchers.keys()) this.unwatch(path);
  }

  private watch(path: string): void {
    if (this.watchers.has(path) || !NodeFS.existsSync(path)) return;
    try {
      const watcher = NodeFS.watch(path, { persistent: false }, (event) => {
        if (event === "rename") this.unwatch(path);
        this.readSoon();
      });
      watcher.on("error", () => this.unwatch(path));
      this.watchers.set(path, watcher);
      this.readSoon();
    } catch (err) {
      reportSyncError(`${this.source.name}-watch`, err);
    }
  }

  private unwatch(path: string): void {
    this.watchers.get(path)?.close();
    this.watchers.delete(path);
  }

  private readSoon(): void {
    if (this.timer !== undefined || this.isReading) return;
    const waitMs = Math.max(SETTLE_MS, this.restUntilMs - performance.now());
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.readNews();
    }, waitMs).unref();
  }

  private async readNews(): Promise<void> {
    if (!this.isWanted()) return;
    const stamp = readDatabaseStamp(this.databases);
    if (stamp === this.readStamp) return;
    this.readStamp = stamp;
    this.isReading = true;
    const startedAtMs = performance.now();
    await this.source.read().catch((err: unknown) => reportSyncError(this.source.name, err));
    const finishedAtMs = performance.now();
    const restMs = Math.max(MIN_REST_MS, (finishedAtMs - startedAtMs) * REST_PER_READ_MS);
    this.restUntilMs = finishedAtMs + restMs;
    this.isReading = false;
    if (readDatabaseStamp(this.databases) !== stamp) this.readSoon();
  }
}

/**
 * Notices at once that an app on this Mac wrote something, instead of at the next pass. What is
 * missed, such as a file that is not there yet, is found by that pass.
 */
export class LocalNews {
  private readonly sources: ReadonlyArray<LocalSourceNews>;

  constructor(sources: ReadonlyArray<LocalSource>, isWanted: () => boolean) {
    this.sources = sources.map((source) => new LocalSourceNews(source, isWanted));
  }

  follow(): void {
    for (const source of this.sources) source.follow();
  }

  stop(): void {
    for (const source of this.sources) source.stop();
  }
}
