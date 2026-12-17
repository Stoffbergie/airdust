// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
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

/** Outcome of a native EventKit `--create`, `--update`, or `--delete` command. */
export interface EventKitWriteResult {
  readonly ok: boolean;
  readonly error?: string | undefined;
  readonly providerEventId?: string | undefined;
  readonly icalUid?: string | undefined;
  readonly calendarId?: string | undefined;
  readonly calendarTitle?: string | undefined;
  readonly occurrenceKey?: string | undefined;
}

/** Input payload delivered over stdin JSON to `airdust-calendar-helper` write subcommands. */
export interface EventKitWritePayload {
  readonly providerEventId?: string | undefined;
  readonly calendarId?: string | undefined;
  readonly title?: string | undefined;
  readonly notes?: string | undefined;
  readonly location?: string | undefined;
  readonly startMs?: number | undefined;
  readonly endMs?: number | undefined;
  readonly isAllDay?: boolean | undefined;
  readonly reminderMinutes?: number | undefined;
}

/** Invokes `airdust-calendar-helper --create|--update|--delete` with payload on stdin. */
export function writeEventKitEventAsync(
  helperPath: string | undefined,
  op: "create" | "update" | "delete",
  payload: EventKitWritePayload,
): Promise<EventKitWriteResult> {
  if (process.platform !== "darwin") {
    return Promise.resolve({ ok: false, error: "not_darwin" });
  }
  if (helperPath === undefined || !NodeFS.existsSync(helperPath)) {
    return Promise.resolve({ ok: false, error: "calendar_helper_missing" });
  }
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn(helperPath, [`--${op}`], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    const chunks: Array<Buffer> = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve({ ok: false, error: "calendar_helper_timeout" });
    }, 15_000);
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ ok: false, error: "calendar_helper_spawn_failed" });
    });
    child.on("close", () => {
      clearTimeout(timer);
      let outcome: EventKitWriteResult = { ok: false, error: "invalid_response" };
      try {
        const parsed = JSON.parse(
          Buffer.concat(chunks).toString("utf8").trim(),
        ) as EventKitWriteResult;
        if (typeof parsed.ok === "boolean") {
          outcome = parsed;
        }
      } catch {
        outcome = { ok: false, error: "invalid_response" };
      }
      resolve(outcome);
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(JSON.stringify(payload));
  });
}
