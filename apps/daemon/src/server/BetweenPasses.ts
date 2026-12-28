// @effect-diagnostics globalDate:off
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import { wakeDueSnoozedItems } from "../store/InboxMutations.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { Connectivity } from "./Connectivity.ts";
import { keepTeamsSignedIn } from "./teamsSignInLook.ts";

interface BetweenPassesOptions {
  readonly store: StoreDb;
  readonly intervalMs: number;
  readonly connectivity: Connectivity;
  readonly onChanged: () => void;
  readonly runOutboxTick: () => Promise<void>;
}

/** What has to be on time by itself, as passes are rare while nobody looks. */
export class BetweenPasses {
  private readonly options: BetweenPassesOptions;
  private stopKeepingTeams: (() => void) | undefined;

  constructor(options: BetweenPassesOptions) {
    this.options = options;
  }

  start(refreshChat: () => Promise<void>): void {
    this.stopKeepingTeams = keepTeamsSignedIn({ ...this.options, refreshChat });
  }

  stop(): void {
    this.stopKeepingTeams?.();
  }

  /** Does the small things that would be late by the next pass, such as waking a snoozed item. */
  look(): void {
    const { connectivity, store, onChanged } = this.options;
    void connectivity.noticeChange().catch((err) => reportSyncError("connection", err));
    try {
      if (wakeDueSnoozedItems(store, Date.now()) > 0) onChanged();
    } catch (err) {
      reportSyncError("sync", err);
    }
  }
}
