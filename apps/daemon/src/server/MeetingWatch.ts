// @effect-diagnostics globalDate:off globalTimers:off
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import { lookAtMeetingCall } from "../adapters/teams/teamsMeetingCalls.ts";
import {
  listMeetingsToWatch,
  queryMeetingsNow,
  rememberMeetingCall,
} from "../store/meetingCalls.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const LOOK_EVERY_MS = 20_000;

interface MeetingWatchOptions {
  readonly store: StoreDb;
  readonly onChanged: () => void;
  readonly isWindowOpen: () => boolean;
}

/** Looks at one meeting. Returns whether something about its call is new. */
async function lookForNews(chatLink: string): Promise<boolean> {
  try {
    const call = await lookAtMeetingCall(chatLink);
    return call !== undefined && rememberMeetingCall(chatLink, call);
  } catch (err) {
    reportSyncError("meetings", err);
    return false;
  }
}

/** Keeps an eye on the meetings of right now while the window is open, and on nothing in between. */
export class MeetingWatch {
  private readonly options: MeetingWatchOptions;
  private timer: ReturnType<typeof setInterval> | undefined;
  private isLooking = false;
  private shownIds = "";

  constructor(options: MeetingWatchOptions) {
    this.options = options;
  }

  start(): void {
    this.timer = setInterval(() => {
      if (!this.isLooking && this.options.isWindowOpen()) void this.look();
    }, LOOK_EVERY_MS).unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  private async look(): Promise<void> {
    this.isLooking = true;
    try {
      const { db } = this.options.store;
      const nowMs = Date.now();
      const links = listMeetingsToWatch(db, { mode: "live", nowMs: nowMs + LOOK_EVERY_MS });
      const looks = await Promise.all(links.map(lookForNews));
      const ids = queryMeetingsNow(db, { mode: "live", nowMs })
        .map(({ eventId }) => eventId)
        .join();
      const hasNews = looks.includes(true) || ids !== this.shownIds;
      this.shownIds = ids;
      if (hasNews) this.options.onChanged();
    } catch (err) {
      reportSyncError("meetings", err);
    } finally {
      this.isLooking = false;
    }
  }
}
