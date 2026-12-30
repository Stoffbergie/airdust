// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import type { CalendarRepeat, MeetingAnswer, NewCalendarRepeat } from "@airdust/contracts";

import { setBackgroundPace } from "../macApp.ts";
import { runMacHelper, stopHelperOnShutdown } from "../macHelper.ts";

const READ_TIMEOUT_MS = 15_000;
const LONG_READ_TIMEOUT_MS = 60_000;
const WRITE_TIMEOUT_MS = 15_000;
const ASK_TIMEOUT_MS = 45_000;
const MAX_READ_BYTES = 128 * 1024 * 1024;

/** One macOS EventKit calendar metadata entry returned by `airdust-calendar-helper`. */
export interface EventKitExportedCalendar {
  readonly accountId: string;
  readonly calendarId: string;
  readonly calendarTitle: string;
  readonly sourceId: string;
  readonly sourceTitle: string;
  readonly sourceType: string;
  readonly colorHex: string;
  readonly allowsContentModifications?: boolean | undefined;
}

/** One event snapshot returned by the bundled Swift `airdust-calendar-helper` (`EventKit`). */
export interface EventKitExportedEvent {
  readonly accountId: string;
  readonly sourceTitle?: string | undefined;
  readonly sourceType?: string | undefined;
  readonly calendarId: string;
  readonly calendarTitle: string;
  readonly colorHex?: string | undefined;
  readonly providerEventId: string;
  readonly occurrenceKey: string;
  readonly icalUid: string;
  readonly title: string;
  readonly notes: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly isAllDay: boolean;
  readonly isRecurring?: boolean | undefined;
  readonly isCancelled?: boolean | undefined;
  /** Whether the owner can be reached during it, as the calendar marks it. */
  readonly isFree?: boolean | undefined;
  readonly canEdit?: boolean | undefined;
  readonly organizerName: string;
  readonly organizerEmail: string;
  readonly rsvpStatus: "pending" | "accepted" | "maybe" | "declined";
  readonly location?: string | undefined;
  readonly url?: string | undefined;
  /** How long before the start it reminds. Negative when that is after it, on an all-day event. */
  readonly reminderMinutes?: number | undefined;
  /** When macOS last announces it before the start. */
  readonly alertMs?: number | undefined;
  readonly repeats?: CalendarRepeat | undefined;
  readonly changedMs?: number | undefined;
  readonly attendees: ReadonlyArray<{
    readonly name: string;
    readonly email: string;
    readonly role: string;
    readonly responseStatus: "pending" | "accepted" | "maybe" | "declined";
  }>;
}

/** Outcome of invoking the Swift EventKit helper, distinguishing failure from an empty calendar. */
export interface EventKitReadResult {
  readonly ok: boolean;
  /** Why macOS let nothing be read: the person said no, or was never asked. */
  readonly refusal?: "denied" | "not_asked" | undefined;
  readonly calendars: Array<EventKitExportedCalendar>;
  readonly events: Array<EventKitExportedEvent>;
}

function sortAttendees(ev: EventKitExportedEvent): EventKitExportedEvent {
  const attendees = ev.attendees.toSorted(
    (a, b) => a.email.localeCompare(b.email) || a.name.localeCompare(b.name),
  );
  return { ...ev, attendees };
}

const REFUSALS: Readonly<Record<string, EventKitReadResult["refusal"]>> = {
  calendar_permission_denied: "denied",
  calendar_access_not_asked: "not_asked",
};

function parseEventKitOutput(raw: string): EventKitReadResult {
  const parsed = JSON.parse(raw.trim()) as unknown;
  if (typeof parsed === "object" && parsed !== null) {
    const obj = parsed as {
      readonly error?: unknown;
      readonly calendars?: unknown;
      readonly events?: unknown;
    };
    if (Array.isArray(obj.events)) {
      return {
        ok: true,
        calendars: Array.isArray(obj.calendars)
          ? (obj.calendars as Array<EventKitExportedCalendar>).toSorted((a, b) =>
              a.calendarId.localeCompare(b.calendarId),
            )
          : [],
        events: (obj.events as Array<EventKitExportedEvent>).map(sortAttendees),
      };
    }
    return {
      ok: false,
      refusal: typeof obj.error === "string" ? REFUSALS[obj.error] : undefined,
      calendars: [],
      events: [],
    };
  }
  return { ok: false, calendars: [], events: [] };
}

/** Path of the signed Swift helper that talks to EventKit. */
export function resolveCalendarHelperPath(): string {
  const envPath = process.env["AIRDUST_CALENDAR_HELPER"];
  if (envPath !== undefined && envPath.length > 0) return envPath;
  const moduleDir = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
  return NodePath.resolve(
    moduleDir,
    "../../../../calendar-helper/.build/release/airdust-calendar-helper",
  );
}

/**
 * Reads every calendar, and the events inside a window. Never brings up the question of macOS. One
 * that can take long is read on the efficiency cores, which takes about a tenth of the energy.
 */
export function readEventKitEventsAsync(
  window: { readonly fromMs: number; readonly toMs: number },
  { canTakeLong = false } = {},
): Promise<EventKitReadResult> {
  const helperPath = resolveCalendarHelperPath();
  if (process.platform !== "darwin" || !NodeFS.existsSync(helperPath)) {
    return Promise.resolve({ ok: false, calendars: [], events: [] });
  }
  return new Promise((resolve) => {
    const helper = NodeChildProcess.execFile(
      helperPath,
      ["--from", String(window.fromMs), "--to", String(window.toMs)],
      {
        encoding: "utf8",
        timeout: canTakeLong ? LONG_READ_TIMEOUT_MS : READ_TIMEOUT_MS,
        killSignal: "SIGKILL",
        maxBuffer: MAX_READ_BYTES,
      },
      (error, stdout) => {
        if (error !== null) {
          resolve({ ok: false, calendars: [], events: [] });
          return;
        }
        try {
          resolve(parseEventKitOutput(stdout));
        } catch {
          resolve({ ok: false, calendars: [], events: [] });
        }
      },
    );
    if (canTakeLong) stopHelperOnShutdown(helper);
    if (canTakeLong && helper.pid !== undefined) void setBackgroundPace(helper.pid, true);
  });
}

/** Outcome of a command for one event. */
export interface EventKitWriteResult {
  readonly ok: boolean;
  readonly error?: string | undefined;
  readonly providerEventId?: string | undefined;
  readonly icalUid?: string | undefined;
  readonly calendarId?: string | undefined;
  readonly calendarTitle?: string | undefined;
  readonly occurrenceKey?: string | undefined;
}

/** What the helper can do with one event. */
export type EventKitCommand = "create" | "update" | "delete" | "open" | "answer";

/** Input payload delivered over stdin JSON to `airdust-calendar-helper` write subcommands. */
export interface EventKitWritePayload {
  readonly providerEventId?: string | undefined;
  readonly occurrenceKey?: string | undefined;
  readonly occurrenceStartMs?: number | undefined;
  readonly isRecurring?: boolean | undefined;
  readonly currentCalendarId?: string | undefined;
  readonly calendarId?: string | undefined;
  readonly title?: string | undefined;
  readonly notes?: string | undefined;
  readonly location?: string | undefined;
  readonly startMs?: number | undefined;
  readonly endMs?: number | undefined;
  readonly isAllDay?: boolean | undefined;
  readonly reminderMinutes?: number | undefined;
  readonly noReminder?: boolean | undefined;
  readonly repeats?: NewCalendarRepeat | undefined;
  readonly answer?: MeetingAnswer | undefined;
  /** Whether an answer counts for every date of a series. */
  readonly isForSeries?: boolean | undefined;
}

/** Creates, changes, answers or deletes an event, or shows it in Calendar.app. */
export function runEventKitCommandAsync(
  helperPath: string | undefined,
  op: EventKitCommand,
  payload: EventKitWritePayload,
): Promise<EventKitWriteResult> {
  return runMacHelper<EventKitWriteResult>(helperPath, {
    flag: `--${op}`,
    payload,
    timeoutMs: WRITE_TIMEOUT_MS,
  });
}

/** Lets macOS ask the person whether Airdust may use Calendar. Returns true when access was granted. */
export async function askForCalendarAccess(): Promise<boolean> {
  const result = await runMacHelper<{ readonly ok: boolean; readonly error?: string }>(
    resolveCalendarHelperPath(),
    {
      flag: "--ask",
      payload: {},
      timeoutMs: ASK_TIMEOUT_MS,
      cancelOnStop: true,
    },
  );
  if (!result.ok && result.error !== undefined) {
    throw new Error(`Calendar helper failed: ${result.error}`);
  }
  return result.ok;
}
