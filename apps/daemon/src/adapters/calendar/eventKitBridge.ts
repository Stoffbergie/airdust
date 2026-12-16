// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

/** One macOS EventKit calendar metadata entry returned by `airdust-calendar-helper`. */
export interface EventKitExportedCalendar {
  readonly accountId: string;
  readonly calendarId: string;
  readonly calendarTitle: string;
  readonly sourceId: string;
  readonly sourceTitle: string;
  readonly sourceType: string;
  readonly colorHex: string;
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
  readonly organizerName: string;
  readonly organizerEmail: string;
  readonly rsvpStatus: "pending" | "accepted" | "maybe" | "declined";
  readonly location?: string | undefined;
  readonly url?: string | undefined;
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
  readonly permissionDenied?: boolean | undefined;
  readonly calendars: Array<EventKitExportedCalendar>;
  readonly events: Array<EventKitExportedEvent>;
}

function parseEventKitOutput(raw: string): EventKitReadResult {
  const parsed = JSON.parse(raw.trim()) as unknown;
  if (Array.isArray(parsed)) {
    return { ok: true, calendars: [], events: parsed as Array<EventKitExportedEvent> };
  }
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
          ? (obj.calendars as Array<EventKitExportedCalendar>)
          : [],
        events: obj.events as Array<EventKitExportedEvent>,
      };
    }
    return {
      ok: false,
      permissionDenied: obj.error === "calendar_permission_denied",
      calendars: [],
      events: [],
    };
  }
  return { ok: false, calendars: [], events: [] };
}

/** Invokes the signed Swift `EventKit` helper asynchronously without blocking daemon RPC requests. */
export function readEventKitEventsAsync(helperPath?: string): Promise<EventKitReadResult> {
  if (process.platform !== "darwin" || helperPath === undefined || !NodeFS.existsSync(helperPath)) {
    return Promise.resolve({ ok: false, calendars: [], events: [] });
  }
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      helperPath,
      [],
      { encoding: "utf8", timeout: 15_000, maxBuffer: 32 * 1024 * 1024 },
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
  });
}
