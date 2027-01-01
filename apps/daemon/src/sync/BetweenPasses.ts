// @effect-diagnostics globalDate:off globalTimers:off
import type { ChatSourceId } from "@airdust/contracts";

import { listChatApps } from "../modules/appModules.ts";
import { listConnectedChatAccountIds } from "../modules/chat/sync/chatAccountHealth.ts";
import { hasOpenChatLine } from "../modules/chat/sync/chatLines.ts";
import { wakeDueSnoozedItems } from "../modules/inbox/store/InboxMutations.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { Connectivity } from "./Connectivity.ts";
import { LocalNews } from "./LocalNews.ts";
import { listLocalSources, type LocalReaders } from "./localSources.ts";
import { MeetingWatch } from "./MeetingWatch.ts";
import { keepAppsSignedIn } from "./signInRenewal.ts";
import { reportSyncError } from "./syncAllProviders.ts";

/** How often an app is asked that says in one small answer which chats have news. */
const LOOK_FOR_NEWS_EVERY_MS = 5000;

interface BetweenPassesOptions {
  readonly store: StoreDb;
  readonly intervalMs: number;
  readonly connectivity: Connectivity;
  readonly onChanged: () => void;
  readonly runOutboxTick: () => Promise<void>;
}

interface SourceReaders extends Omit<LocalReaders, "readChats"> {
  /** Reads these chat apps again, or all of them. */
  readonly refreshChat: (sources?: ReadonlyArray<ChatSourceId>) => Promise<void>;
  /** Whether every pass counts. */
  readonly isWatched: () => boolean;
  /** Whether notifications are on and someone is at the Mac. */
  readonly canBeTold: () => boolean;
  readonly isWindowOpen: () => boolean;
  readonly onChatChanged: () => void;
}

/** What has to be on time by itself, as passes are rare while nobody looks. */
export class BetweenPasses {
  private readonly options: BetweenPassesOptions;
  private stopKeepingSignIns: (() => void) | undefined;
  private stopsHearing: ReadonlyArray<(() => void) | undefined> = [];
  private localNews: LocalNews | undefined;
  private meetings: MeetingWatch | undefined;
  private newsTimer: ReturnType<typeof setInterval> | undefined;

  constructor(options: BetweenPassesOptions) {
    this.options = options;
  }

  start(readers: SourceReaders): void {
    const { refreshChat, isWatched, canBeTold, isWindowOpen, onChatChanged } = readers;
    this.stopKeepingSignIns = keepAppsSignedIn({ ...this.options, refreshChat });
    const readChats = (source: ChatSourceId) => refreshChat([source]);
    this.localNews = new LocalNews(listLocalSources({ ...readers, readChats }), isWatched);
    this.meetings = new MeetingWatch({ ...this.options, isWindowOpen });
    this.meetings.start();
    const { store } = this.options;
    const wantsNewsAtOnce = () => isWindowOpen() || canBeTold();
    this.stopsHearing = listChatApps().map(({ hearNews }) =>
      hearNews?.({ store, wantsNewsAtOnce, refreshChat, onChatChanged }),
    );
    this.newsTimer = setInterval(() => {
      const isWanted = isWindowOpen() || (canBeTold() && this.hearsAllNews());
      if (isWanted) void this.lookForNews(onChatChanged);
    }, LOOK_FOR_NEWS_EVERY_MS).unref();
  }

  private async lookForNews(onChatChanged: () => void): Promise<void> {
    const looks = listChatApps().map(async ({ id, lookForNews }) => {
      try {
        await lookForNews?.(this.options.store, onChatChanged);
      } catch (err) {
        reportSyncError(id, err);
      }
    });
    await Promise.all(looks);
  }

  stop(): void {
    this.stopKeepingSignIns?.();
    this.localNews?.stop();
    this.meetings?.stop();
    for (const stop of this.stopsHearing) stop?.();
    clearInterval(this.newsTimer);
  }

  /** Reads an app on this Mac again as soon as it writes something. Asked again for new files. */
  followLocalNews(): void {
    this.localNews?.follow();
  }

  /**
   * Whether everything that can bring news says so by itself: the apps on this Mac by what they
   * write, and every account of Teams and Slack over an open line.
   */
  hearsAllNews(): boolean {
    const accountIds = (["teams", "slack"] as const).flatMap((source) =>
      listConnectedChatAccountIds(this.options.store, source),
    );
    return accountIds.every(hasOpenChatLine);
  }

  /** Sees which meetings of now are on, for someone who asks. */
  async lookAtMeetings(): Promise<void> {
    await this.meetings?.lookNow();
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
