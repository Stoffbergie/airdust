// @effect-diagnostics globalDate:off
import {
  type EventKitReadResult,
  readEventKitEventsAsync,
  stopCalendarHelperChildren,
} from "../adapters/calendar/eventKitBridge.ts";
import { applyEventKitRead, type CalendarWindow } from "../adapters/calendar/eventKitSync.ts";
import { refreshInviteInbox } from "../adapters/calendar/inviteInbox.ts";
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import type { SyncHealth } from "../adapters/SyncHealth.ts";
import { startOfDay } from "../store/calendarDaySlices.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const NEAR_DAYS = { back: 30, ahead: 90 } as const;
const WIDE_DAYS = { back: 365, ahead: 730 } as const;
const WIDE_READ_EVERY_MS = 30 * 60_000;
const WIDE_READ_RETRY_MS = 5 * 60_000;
const VIEWED_WINDOW_KEPT_MS = 2 * 60_000;
const VIEWED_WINDOW_FRESH_MS = 10_000;

function windowAroundToday(days: { readonly back: number; readonly ahead: number }) {
  const nowMs = Date.now();
  return {
    fromMs: startOfDay(nowMs, false, -days.back),
    toMs: startOfDay(nowMs, false, days.ahead),
  };
}

function covers(outer: CalendarWindow, inner: CalendarWindow): boolean {
  return outer.fromMs <= inner.fromMs && outer.toMs >= inner.toMs;
}

/** What macOS lets Airdust do with the calendar, as far as the last read could tell. */
export type CalendarAccess = "unknown" | "granted" | "denied" | "not_asked";

interface CalendarSyncOptions {
  readonly store: StoreDb;
  readonly health: SyncHealth;
  readonly onChanged: () => void;
  readonly onPassFinished: () => void;
}

/**
 * Keeps the store in step with Apple Calendar. The days around today are read often, the years
 * around them now and then, and any other dates while they are on screen.
 */
export class CalendarSync {
  private readonly options: CalendarSyncOptions;
  private readonly applied = new Map<string, string>();
  private chain: Promise<void> = Promise.resolve();
  private queuedRefresh: Promise<void> | undefined;
  private viewed:
    | { readonly window: CalendarWindow; seenAtMs: number; readAtMs: number }
    | undefined;
  private nextWideReadAtMs = 0;
  private writesFinished = 0;
  private access: CalendarAccess = "unknown";
  private stopped = false;

  constructor(options: CalendarSyncOptions) {
    this.options = options;
  }

  get permission(): CalendarAccess {
    return this.access;
  }

  refresh(): Promise<void> {
    this.queuedRefresh ??= this.enqueue(async () => {
      this.queuedRefresh = undefined;
      await this.readDueWindows();
    });
    return this.queuedRefresh;
  }

  /** Reads the days an event was on and is on now, so a change shows before the next pass. */
  async readAfterWrite(
    eventId: string | undefined,
    spans: ReadonlyArray<CalendarWindow>,
  ): Promise<void> {
    this.writesFinished += 1;
    if (eventId !== undefined) this.applied.delete(eventId);
    for (const span of spans) {
      await this.readWindow({
        fromMs: startOfDay(span.fromMs, false),
        toMs: startOfDay(Math.max(span.fromMs, span.toMs - 1), false, 1),
      });
    }
    this.refreshInvites();
    if (this.nextWideReadAtMs === 0) void this.refresh();
  }

  reapplyEverything(): void {
    this.applied.clear();
    this.nextWideReadAtMs = 0;
  }

  noteViewed(window: CalendarWindow): void {
    const nowMs = Date.now();
    const same = this.viewed?.window.fromMs === window.fromMs;
    this.viewed = { window, seenAtMs: nowMs, readAtMs: same ? (this.viewed?.readAtMs ?? 0) : 0 };
    if (this.viewedWindowDue(nowMs) !== undefined) void this.refresh();
  }

  stop(): void {
    this.stopped = true;
    stopCalendarHelperChildren();
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.chain = this.chain
      .then(task)
      .catch((err: unknown) => {
        reportSyncError("calendar", err);
        this.options.health.recordFailure("calendar");
      })
      .then(() => this.options.onPassFinished());
    return this.chain;
  }

  private viewedWindowDue(nowMs: number): CalendarWindow | undefined {
    const viewed = this.viewed;
    if (viewed === undefined || nowMs - viewed.seenAtMs > VIEWED_WINDOW_KEPT_MS) return undefined;
    if (nowMs - viewed.readAtMs < VIEWED_WINDOW_FRESH_MS) return undefined;
    return covers(windowAroundToday(NEAR_DAYS), viewed.window) ? undefined : viewed.window;
  }

  private async readDueWindows(): Promise<void> {
    const viewedWindow = this.viewedWindowDue(Date.now());
    if (viewedWindow !== undefined) {
      const read = await this.readWindow(viewedWindow);
      if (read?.ok === true && this.viewed?.window === viewedWindow) {
        this.viewed.readAtMs = Date.now();
      }
    }
    const near = await this.readWindow(windowAroundToday(NEAR_DAYS));
    if (near?.ok === true && Date.now() >= this.nextWideReadAtMs) {
      const wide = await this.readWindow(windowAroundToday(WIDE_DAYS));
      this.nextWideReadAtMs =
        Date.now() + (wide?.ok === true ? WIDE_READ_EVERY_MS : WIDE_READ_RETRY_MS);
    }
    this.refreshInvites();
    if (near !== undefined) this.recordHealth(near);
  }

  private refreshInvites(): void {
    if (!this.stopped && refreshInviteInbox(this.options.store, Date.now())) {
      this.options.onChanged();
    }
  }

  private recordHealth(read: EventKitReadResult): void {
    if (!read.ok && read.refusal === undefined) {
      throw new Error("The calendar helper gave no usable answer");
    }
    this.options.health.recordSuccess("calendar");
  }

  /** Reads and stores one stretch of time. Returns nothing when the answer came too late to use. */
  private async readWindow(window: CalendarWindow): Promise<EventKitReadResult | undefined> {
    if (this.stopped) return undefined;
    const writesBefore = this.writesFinished;
    const read = await readEventKitEventsAsync(window);
    if (this.stopped) return undefined;
    if (writesBefore !== this.writesFinished) {
      void this.refresh();
      return undefined;
    }
    if (read.ok) this.access = "granted";
    else if (read.refusal !== undefined) this.access = read.refusal;
    if (!read.ok) return read;
    const applied = applyEventKitRead(this.options.store, read, { window, applied: this.applied });
    if (applied.mayReachFurther) this.nextWideReadAtMs = 0;
    if (applied.changed) this.options.onChanged();
    return read;
  }
}
