// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off
import * as NodeTimersPromises from "node:timers/promises";

import { findMeetings } from "../modules/appModules.ts";
import { readCalendarOfNow } from "../modules/calendar/store/calendarOfNow.ts";
import {
  forgetMeetingCall,
  listMeetingsNow,
  listMeetingsToWatch,
  rememberMeetingCall,
} from "../modules/calendar/store/meetingCalls.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { reportSyncError } from "./syncAllProviders.ts";

const LOOK_EVERY_MS = 20_000;
const FRESH_FOR_READER_MS = 10_000;
/** How long a reader waits for the chats of the meetings of now. */
const READER_WAIT_MS = 2500;
const FAILED_LOOKS_TO_FORGET = 3;

interface MeetingWatchOptions {
  readonly store: StoreDb;
  readonly onChanged: () => void;
  readonly isWindowOpen: () => boolean;
}

/** Keeps an eye on the meetings of right now while the window is open, and on nothing in between. */
export class MeetingWatch {
  private readonly options: MeetingWatchOptions;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** The meetings being looked at, so that one with a slow chat does not hold up the others. */
  private readonly underway = new Map<string, Promise<void>>();
  private lookedAtMs = 0;
  /** How many looks in a row told nothing, by meeting. */
  private readonly failedLooks = new Map<string, number>();
  private shownIds = "";

  constructor(options: MeetingWatchOptions) {
    this.options = options;
  }

  start(): void {
    this.timer = setInterval(() => {
      if (this.options.isWindowOpen()) this.look();
    }, LOOK_EVERY_MS).unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /**
   * Looks for someone who asks now, unless that was done just now. Waits for the answers for a
   * short while after the look began, so one slow chat holds up only the first to ask.
   */
  async lookNow(): Promise<void> {
    if (Date.now() - this.lookedAtMs >= FRESH_FOR_READER_MS) this.look();
    const leftMs = Math.max(0, this.lookedAtMs + READER_WAIT_MS - Date.now());
    const late = NodeTimersPromises.setTimeout(leftMs, undefined, { ref: false });
    await Promise.race([Promise.all(this.underway.values()), late]);
  }

  private look(): void {
    this.lookedAtMs = Date.now();
    try {
      const nowMs = Date.now();
      const { events } = readCalendarOfNow(this.options.store, { mode: "live", nowMs });
      const links = listMeetingsToWatch(events, nowMs);
      for (const link of this.failedLooks.keys()) {
        if (!links.includes(link)) this.failedLooks.delete(link);
      }
      for (const link of links) {
        if (this.underway.has(link)) continue;
        const look = this.lookAt(link).finally(() => this.underway.delete(link));
        this.underway.set(link, look);
      }
      const ids = listMeetingsNow(events, nowMs)
        .map(({ eventId }) => eventId)
        .join();
      if (ids === this.shownIds) return;
      this.shownIds = ids;
      this.options.onChanged();
    } catch (err) {
      reportSyncError("meetings", err);
    }
  }

  /** Looks at one meeting, and shows at once what is new about its call. */
  private async lookAt(chatLink: string): Promise<void> {
    try {
      const call = await findMeetings()?.lookAtCall(this.options.store, chatLink);
      if (call === undefined) {
        if (this.noteFailedLook(chatLink)) this.options.onChanged();
        return;
      }
      this.failedLooks.delete(chatLink);
      const isNews = call !== "further-back" && rememberMeetingCall(chatLink, call);
      if (isNews) this.options.onChanged();
    } catch (err) {
      reportSyncError("meetings", err);
    }
  }

  /** What was seen of a call says nothing once it cannot be seen for a while. */
  private noteFailedLook(chatLink: string): boolean {
    const count = (this.failedLooks.get(chatLink) ?? 0) + 1;
    this.failedLooks.set(chatLink, count);
    return count >= FAILED_LOOKS_TO_FORGET && forgetMeetingCall(chatLink);
  }
}
