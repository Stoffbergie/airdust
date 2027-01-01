// @effect-diagnostics globalDate:off
import type { ConfiguredSourceId } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

import type { LastRead } from "../modules/accounts/store/accountReadState.ts";
import { listAccountIds } from "../modules/accounts/store/SourceSwitches.ts";
import type { GrantableAccount } from "../modules/agents/store/AgentConnectionQueries.ts";
import { querySourceConfigs } from "../modules/agents/store/drafts/AgentDraftQueries.ts";
import { readChatLastRead } from "../modules/chat/sync/chatReach.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const FAILURES_BEFORE_REPORTING = 2;
/** While someone reads, each source is read every 15 seconds. */
const CURRENT_FOR_MS = 60_000;
/** The sources on this Mac, which an assistant is given as they are now. */
const LOCAL_SOURCES = [
  { id: "mail", name: "Mail" },
  { id: "calendar", name: "Calendar" },
  { id: "notes", name: "Notes" },
  { id: "reminders", name: "Reminders" },
] as const;

/** Remembers which local sources keep failing so the window can say so instead of looking current. */
export class SyncHealth {
  private readonly failuresInARow = new Map<ConfiguredSourceId, number>();
  private readonly currentAtMs = new Map<ConfiguredSourceId, number>();

  recordSuccess(source: ConfiguredSourceId): void {
    this.failuresInARow.delete(source);
  }

  /** What is stored for a source is what this Mac had at that moment. */
  noteCurrent(source: ConfiguredSourceId, atMs: number): void {
    this.currentAtMs.set(source, atMs);
  }

  /** When an account was last read. */
  lastRead(account: Pick<GrantableAccount, "id" | "source">): LastRead | undefined {
    if (isChatSource(account.source)) return readChatLastRead(account.id);
    const source = LOCAL_SOURCES.find(({ id }) => id === account.source);
    const atMs = source && this.currentAtMs.get(source.id);
    return atMs === undefined ? undefined : { atMs, isWhole: true };
  }

  recordFailure(source: ConfiguredSourceId): void {
    this.failuresInARow.set(source, (this.failuresInARow.get(source) ?? 0) + 1);
  }

  /**
   * Syncs one source, remembers how that went and leaves its error to the caller. A source that
   * answers with false was not there to read, so what is stored for it may be old.
   */
  async track(
    source: ConfiguredSourceId,
    syncSource: () => void | Promise<void | boolean>,
  ): Promise<void> {
    const startedAtMs = Date.now();
    try {
      const wasRead = await syncSource();
      this.recordSuccess(source);
      if (wasRead !== false) this.noteCurrent(source, startedAtMs);
    } catch (err) {
      this.recordFailure(source);
      throw err;
    }
  }

  /** Says which sources a late pass did not read yet, or were not read for another reason. */
  describeOutdated(store: StoreDb, lateFromMs: number | undefined): string | undefined {
    const currentFromMs = lateFromMs ?? Date.now() - CURRENT_FOR_MS;
    const configs = querySourceConfigs(store.db);
    const outdated = LOCAL_SOURCES.filter(({ id }) => {
      const isCurrent = (this.currentAtMs.get(id) ?? 0) >= currentFromMs;
      const isUsed = configs[id].isOff !== true && listAccountIds(store, id, true).length > 0;
      return isUsed && !isCurrent;
    });
    if (outdated.length === 0) return undefined;
    return outdated.map((source) => this.describeLastRead(source)).join(" ");
  }

  private describeLastRead({ id, name }: (typeof LOCAL_SOURCES)[number]): string {
    const atMs = this.currentAtMs.get(id);
    if (atMs === undefined) return `${name} may be out of date: not read since Airdust started.`;
    const time = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
    return `${name} may be out of date: last read ${time.format(atMs)}.`;
  }

  /** Whether any source failed the last time it was read. */
  hasFailure(): boolean {
    return this.failuresInARow.size > 0;
  }

  /** Sources that failed more than once in a row; a single miss is usually a busy database. */
  failingSources(): ReadonlyArray<ConfiguredSourceId> {
    return [...this.failuresInARow]
      .filter(([, failures]) => failures >= FAILURES_BEFORE_REPORTING)
      .map(([source]) => source);
  }
}
