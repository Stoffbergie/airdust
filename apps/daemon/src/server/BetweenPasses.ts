// @effect-diagnostics globalDate:off globalTimers:off
import type { ChatSourceId } from "@airdust/contracts";

import { listConnectedChatAccountIds } from "../adapters/chatAccountHealth.ts";
import { hasOpenChatLine } from "../adapters/chatLines.ts";
import { lookForSlackNews } from "../adapters/slack/syncSlack.ts";
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import { wakeDueSnoozedItems } from "../store/InboxMutations.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { Connectivity } from "./Connectivity.ts";
import { LocalNews } from "./LocalNews.ts";
import { listLocalSources, type LocalReaders } from "./localSources.ts";
import { MeetingWatch } from "./MeetingWatch.ts";
import { TeamsNews } from "./TeamsNews.ts";
import { keepTeamsSignedIn } from "./teamsSignInLook.ts";

/** Slack says in one small answer which chats have news, so it can be asked more than each pass. */
const SLACK_NEWS_EVERY_MS = 5000;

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
  private stopKeepingTeams: (() => void) | undefined;
  private localNews: LocalNews | undefined;
  private meetings: MeetingWatch | undefined;
  private teamsNews: TeamsNews | undefined;
  private slackTimer: ReturnType<typeof setInterval> | undefined;

  constructor(options: BetweenPassesOptions) {
    this.options = options;
  }

  start(readers: SourceReaders): void {
    const { refreshChat, isWatched, canBeTold, isWindowOpen, onChatChanged } = readers;
    this.stopKeepingTeams = keepTeamsSignedIn({ ...this.options, refreshChat });
    const readWhatsApp = () => refreshChat(["whatsapp"]);
    this.localNews = new LocalNews(listLocalSources({ ...readers, readWhatsApp }), isWatched);
    this.meetings = new MeetingWatch({ ...this.options, isWindowOpen });
    this.meetings.start();
    const { store } = this.options;
    const wantsNewsAtOnce = () => isWindowOpen() || canBeTold();
    this.teamsNews = new TeamsNews({ store, wantsNewsAtOnce, refreshChat, onChatChanged });
    this.teamsNews.start();
    this.slackTimer = setInterval(() => {
      const isWanted = isWindowOpen() || (canBeTold() && this.hearsAllNews());
      if (isWanted) void this.lookForSlackNews(onChatChanged);
    }, SLACK_NEWS_EVERY_MS).unref();
  }

  private async lookForSlackNews(onChatChanged: () => void): Promise<void> {
    await lookForSlackNews(this.options.store, onChatChanged).catch((err: unknown) =>
      reportSyncError("slack", err),
    );
  }

  stop(): void {
    this.stopKeepingTeams?.();
    this.localNews?.stop();
    this.meetings?.stop();
    this.teamsNews?.stop();
    clearInterval(this.slackTimer);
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
