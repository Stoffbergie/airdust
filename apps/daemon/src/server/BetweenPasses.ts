// @effect-diagnostics globalDate:off
import type { ChatSourceId } from "@airdust/contracts";

import { reportSyncError } from "../adapters/syncAllProviders.ts";
import { wakeDueSnoozedItems } from "../store/InboxMutations.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { Connectivity } from "./Connectivity.ts";
import { LocalNews } from "./LocalNews.ts";
import { listLocalSources, type LocalReaders } from "./localSources.ts";
import { keepTeamsSignedIn } from "./teamsSignInLook.ts";

interface BetweenPassesOptions {
  readonly store: StoreDb;
  readonly intervalMs: number;
  readonly connectivity: Connectivity;
  readonly onChanged: () => void;
  readonly runOutboxTick: () => Promise<void>;
}

interface SourceReaders extends Omit<LocalReaders, "readWhatsApp"> {
  /** Reads these chat apps again, or all of them. */
  readonly refreshChat: (sources?: ReadonlyArray<ChatSourceId>) => Promise<void>;
  /** Whether someone looks or wants to be told. */
  readonly isWatched: () => boolean;
}

/** What has to be on time by itself, as passes are rare while nobody looks. */
export class BetweenPasses {
  private readonly options: BetweenPassesOptions;
  private stopKeepingTeams: (() => void) | undefined;
  private localNews: LocalNews | undefined;

  constructor(options: BetweenPassesOptions) {
    this.options = options;
  }

  start(readers: SourceReaders): void {
    const { refreshChat, isWatched } = readers;
    this.stopKeepingTeams = keepTeamsSignedIn({ ...this.options, refreshChat });
    const readWhatsApp = () => refreshChat(["whatsapp"]);
    this.localNews = new LocalNews(listLocalSources({ ...readers, readWhatsApp }), isWatched);
  }

  stop(): void {
    this.stopKeepingTeams?.();
    this.localNews?.stop();
  }

  /** Reads an app on this Mac again as soon as it writes something. Asked again for new files. */
  followLocalNews(): void {
    this.localNews?.follow();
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
