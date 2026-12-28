// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  type EventKitReadResult,
  readEventKitEventsAsync,
} from "../adapters/calendar/eventKitBridge.ts";
import type { AppliedEvent } from "../adapters/calendar/eventKitRows.ts";
import { applyEventKitRead, type CalendarWindow } from "../adapters/calendar/eventKitSync.ts";
import { refreshInviteInbox } from "../adapters/calendar/inviteInbox.ts";
import { stopWaitingMacHelpers } from "../adapters/macHelper.ts";
import { reportSyncError } from "../adapters/syncAllProviders.ts";
import type { SyncHealth } from "../adapters/SyncHealth.ts";
import { readDatabaseStamp } from "../adapters/unchangedSource.ts";
import { startOfDay } from "../store/calendarDaySlices.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const NEAR_DAYS = { back: 30, ahead: 90 } as const;
const WIDE_DAYS = { back: 365, ahead: 730 } as const;
const WIDE_READ_EVERY_MS = 30 * 60_000;
/** How soon the years are read again when that failed or when the calendar has changed. */
const WIDE_READ_RETRY_MS = 5 * 60_000;
const VIEWED_WINDOW_KEPT_MS = 2 * 60_000;
const VIEWED_WINDOW_FRESH_MS = 10_000;
const MAX_VIEWED_WINDOWS = 2;
/** The days around today are read again after this, even when macOS seems to have changed nothing. */
const UNCHANGED_READ_EVERY_MS = 5 * 60_000;

/** Where macOS keeps the calendar, on this version and the ones before. */
const CALENDAR_DATABASES = [
  ["Library", "Group Containers", "group.com.apple.calendar", "Calendar.sqlitedb"],
  ["Library", "Calendars", "Calendar.sqlitedb"],
].map((parts) => NodePath.join(NodeOS.homedir(), ...parts));

/** Changes whenever macOS has written to the calendar. Nothing when that cannot be told. */
function readCalendarStamp(): string | undefined {
  try {
    const existing = CALENDAR_DATABASES.filter((path) => NodeFS.existsSync(path));
    return existing.length === 0 ? undefined : readDatabaseStamp(existing);
  } catch {
    return undefined;
  }
}

/** The state of the calendar that the days around today were last read in. */
interface NearRead {
  readonly stamp: string | undefined;
  readonly fromMs: number;
  readonly atMs: number;
}

interface ViewedWindow {
  readonly window: CalendarWindow;
  seenAtMs: number;
  readAtMs: number;
}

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
  private readonly applied = new Map<string, AppliedEvent>();
  private chain: Promise<void> = Promise.resolve();
  private queuedRefresh: Promise<void> | undefined;
  private viewed: Array<ViewedWindow> = [];
  private readWindows: ReadonlyArray<CalendarWindow> = [];
  private knownCalendars = new Set<string>();
  private nextWideReadAtMs = 0;
  private lastNearRead: NearRead | undefined;
  private lastWideRead: Omit<NearRead, "fromMs"> | undefined;
  private writesFinished = 0;
  private isOwnChangeUnread = false;
  private access: CalendarAccess = "unknown";
  private hasCompletedImport = false;
  private hasReadInvites = false;
  private hasWideReadFailed = false;
  private stopped = false;

  constructor(options: CalendarSyncOptions) {
    this.options = options;
  }

  get permission(): CalendarAccess {
    return this.access;
  }

  get isInitialImportPending(): boolean {
    if (this.access === "denied" || this.access === "not_asked") return false;
    return !this.hasCompletedImport;
  }

  /** Whether the inbox has every invite the calendar has, which it does not before the first read. */
  get knowsInvites(): boolean {
    return this.hasReadInvites;
  }

  refresh(): Promise<void> {
    this.queuedRefresh ??= this.enqueue(async () => {
      this.queuedRefresh = undefined;
      await this.readDueWindows();
    });
    return this.queuedRefresh;
  }

  /** Reads again although macOS wrote nothing, since access can change without that. */
  recheckAccess(): Promise<void> {
    this.lastNearRead = undefined;
    return this.refresh();
  }

  /** Reads the days an event was on and is on now, so a change shows before the next pass. */
  async readAfterWrite(
    eventId: string | undefined,
    spans: ReadonlyArray<CalendarWindow>,
  ): Promise<void> {
    this.writesFinished += 1;
    this.isOwnChangeUnread = true;
    this.lastNearRead = undefined;
    const known = eventId === undefined ? undefined : this.applied.get(eventId);
    if (eventId !== undefined && known !== undefined) {
      this.applied.set(eventId, { ...known, print: undefined });
    }
    for (const span of spans) {
      const days = {
        fromMs: startOfDay(span.fromMs, false),
        toMs: startOfDay(Math.max(span.fromMs, span.toMs - 1), false, 1),
      };
      await this.readWindow(days, { isOwnChange: true });
    }
    this.refreshInvites();
    if (this.nextWideReadAtMs === 0) void this.refresh();
  }

  reapplyEverything(): void {
    this.applied.clear();
    this.lastNearRead = undefined;
    this.nextWideReadAtMs = 0;
    this.hasWideReadFailed = false;
  }

  /** Whether the days in a window are known, so that one without events is really free. */
  hasRead(window: CalendarWindow): boolean {
    return this.readWindows.some((known) => covers(known, window));
  }

  noteViewed(window: CalendarWindow): void {
    const nowMs = Date.now();
    if (covers(windowAroundToday(NEAR_DAYS), window)) return;
    const existing = this.viewed.find(
      (entry) => entry.window.fromMs === window.fromMs && entry.window.toMs === window.toMs,
    );
    const next = existing ?? { window, seenAtMs: nowMs, readAtMs: 0 };
    next.seenAtMs = nowMs;
    this.viewed = [next, ...this.viewed.filter((entry) => entry !== existing)].slice(
      0,
      MAX_VIEWED_WINDOWS,
    );
    if (this.viewedWindowsDue(nowMs).length > 0) void this.refresh();
  }

  stop(): void {
    this.stopped = true;
    stopWaitingMacHelpers();
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.chain = this.chain
      .then(task)
      .catch((err: unknown) => {
        reportSyncError("calendar", err);
        this.options.health.recordFailure("calendar");
        this.hasCompletedImport = true;
      })
      .then(() => {
        try {
          this.options.onPassFinished();
        } catch (err: unknown) {
          reportSyncError("calendar", err);
        }
      });
    return this.chain;
  }

  private viewedWindowsDue(nowMs: number): ReadonlyArray<ViewedWindow> {
    const near = windowAroundToday(NEAR_DAYS);
    this.viewed = this.viewed.filter(
      (entry) => nowMs - entry.seenAtMs <= VIEWED_WINDOW_KEPT_MS && !covers(near, entry.window),
    );
    return this.viewed.filter((entry) => nowMs - entry.readAtMs >= VIEWED_WINDOW_FRESH_MS);
  }

  /** Whether macOS wrote nothing to the calendar since the years around today were last asked for. */
  private isWideReadCurrent(): boolean {
    const stamp = this.lastWideRead?.stamp;
    return stamp !== undefined && stamp === readCalendarStamp();
  }

  /** Due now and then, and sooner when macOS has written to the calendar since. */
  private isWideReadDue(): boolean {
    const nowMs = Date.now();
    if (nowMs >= this.nextWideReadAtMs) return true;
    const last = this.lastWideRead;
    if (last?.stamp === undefined || nowMs - last.atMs < WIDE_READ_RETRY_MS) return false;
    return !this.isWideReadCurrent();
  }

  private async readWideWindow(): Promise<EventKitReadResult | undefined> {
    const stamp = readCalendarStamp();
    const wide = await this.readWindow(windowAroundToday(WIDE_DAYS));
    if (wide === undefined || wide.refusal !== undefined) return wide;
    this.hasWideReadFailed = !wide.ok;
    this.nextWideReadAtMs = Date.now() + (wide.ok ? WIDE_READ_EVERY_MS : WIDE_READ_RETRY_MS);
    this.lastWideRead = { stamp, atMs: Date.now() };
    return wide;
  }

  /** Reads the years alone when they are due, as they hold the days around today. */
  private async readAroundToday(nearWindow: CalendarWindow) {
    const isWideFirst = this.hasCompletedImport && this.isWideReadDue();
    const first = isWideFirst ? await this.readWideWindow() : undefined;
    if (first?.ok === true || first?.refusal !== undefined) {
      return { near: first, hasWideFailed: false };
    }
    const near = await this.readWindow(nearWindow);
    const isWideNext = !isWideFirst && near?.ok === true && this.isWideReadDue();
    const wide = isWideNext ? await this.readWideWindow() : first;
    return { near, hasWideFailed: wide?.ok === false && wide.refusal === undefined };
  }

  private async readDueWindows(): Promise<void> {
    const startedAtMs = Date.now();
    for (const entry of this.viewedWindowsDue(Date.now())) {
      const read = await this.readWindow(entry.window);
      if (read?.ok === true) entry.readAtMs = Date.now();
    }
    if (this.isNearReadCurrent()) {
      this.options.health.noteCurrent("calendar", startedAtMs);
      this.refreshInvites();
      return;
    }
    const nearWindow = windowAroundToday(NEAR_DAYS);
    const stamp = readCalendarStamp();
    const read = await this.readAroundToday(nearWindow);
    this.refreshInvites();
    if (read.near?.ok === true && !this.hasWideReadFailed) this.hasReadInvites = true;
    if (read.hasWideFailed) throw new Error("The calendar helper gave no usable answer");
    if (read.near !== undefined) this.recordHealth(read.near);
    if (read.near?.ok !== true) return;
    this.hasCompletedImport = true;
    this.options.health.noteCurrent("calendar", startedAtMs);
    this.isOwnChangeUnread = false;
    this.lastNearRead = { stamp, fromMs: nearWindow.fromMs, atMs: Date.now() };
  }

  /** Whether macOS wrote nothing to the calendar since the days around today were read. */
  private isNearReadCurrent(): boolean {
    const last = this.lastNearRead;
    if (last?.stamp === undefined || this.isWideReadDue()) return false;
    const isRecent = Date.now() - last.atMs < UNCHANGED_READ_EVERY_MS;
    const isSameDay = last.fromMs === windowAroundToday(NEAR_DAYS).fromMs;
    return isRecent && isSameDay && last.stamp === readCalendarStamp();
  }

  /** Rebuilds calendar invite rows in the inbox after calendars are switched on or off. */
  refreshInvites(): void {
    if (!this.stopped && refreshInviteInbox(this.options.store, Date.now())) {
      this.options.onChanged();
    }
  }

  private recordHealth(read: EventKitReadResult): void {
    if (!read.ok && read.refusal === undefined) {
      throw new Error("The calendar helper gave no usable answer");
    }
    if (!this.hasWideReadFailed) this.options.health.recordSuccess("calendar");
  }

  private noteCalendars(calendars: EventKitReadResult["calendars"]): void {
    const hasNewCalendar =
      this.readWindows.length > 0 &&
      calendars.some((calendar) => !this.knownCalendars.has(calendar.accountId));
    this.knownCalendars = new Set(calendars.map((calendar) => calendar.accountId));
    if (!hasNewCalendar) return;
    this.readWindows = [];
    this.nextWideReadAtMs = 0;
    for (const entry of this.viewed) entry.readAtMs = 0;
    if (this.viewedWindowsDue(Date.now()).length > 0) void this.refresh();
  }

  private recordReadWindow(window: CalendarWindow): boolean {
    if (this.hasRead(window)) return false;
    const others = this.readWindows.filter((known) => !covers(window, known));
    this.readWindows = [...others, window];
    return true;
  }

  /** Asks for the years at once after a change made in Airdust, and else after a pause. */
  private hastenWideRead(isOwnChange: boolean): void {
    const pauseEndsAtMs = (this.lastWideRead?.atMs ?? 0) + WIDE_READ_RETRY_MS;
    this.nextWideReadAtMs = isOwnChange ? 0 : Math.min(this.nextWideReadAtMs, pauseEndsAtMs);
  }

  /** Reads and stores one stretch of time. Returns nothing when the answer came too late to use. */
  private async readWindow(
    window: CalendarWindow,
    { isOwnChange = false } = {},
  ): Promise<EventKitReadResult | undefined> {
    if (this.stopped) return undefined;
    const writesBefore = this.writesFinished;
    const read = await readEventKitEventsAsync(window);
    if (this.stopped) return undefined;
    if (writesBefore !== this.writesFinished) {
      void this.refresh();
      return undefined;
    }
    if (read.ok) this.access = "granted";
    else if (read.refusal !== undefined) {
      this.access = read.refusal;
      this.hasWideReadFailed = false;
    }
    if (!read.ok) return read;
    this.noteCalendars(read.calendars);
    const applied = applyEventKitRead(this.options.store, read, { window, applied: this.applied });
    if (applied.mayReachFurther && !this.isWideReadCurrent()) {
      this.hastenWideRead(isOwnChange || this.isOwnChangeUnread);
    }
    const isNews = this.recordReadWindow(window);
    if (applied.changed || isNews) this.options.onChanged();
    return read;
  }
}
