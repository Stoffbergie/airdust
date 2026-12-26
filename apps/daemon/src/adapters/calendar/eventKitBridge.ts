// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import type { CalendarRepeat, NewCalendarRepeat } from "@airdust/contracts";

const READ_TIMEOUT_MS = 15_000;
const WRITE_TIMEOUT_MS = 15_000;
const ASK_TIMEOUT_MS = 45_000;
const MAX_READ_BYTES = 128 * 1024 * 1024;
const activeHelperChildren = new Set<NodeChildProcess.ChildProcess>();

/**
 * Stops any in-flight calendar helper process so daemon shutdown never waits on an unanswered
 * prompt.
 */
export function stopCalendarHelperChildren(): void {
  for (const child of activeHelperChildren) {
    child.kill("SIGTERM");
  }
  activeHelperChildren.clear();
}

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
  readonly canEdit?: boolean | undefined;
  readonly organizerName: string;
  readonly organizerEmail: string;
  readonly rsvpStatus: "pending" | "accepted" | "maybe" | "declined";
  readonly location?: string | undefined;
  readonly url?: string | undefined;
  /** How long before the start it reminds. Negative when that is after it, on an all-day event. */
  readonly reminderMinutes?: number | undefined;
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

/** Reads every calendar, and the events inside a window. Never brings up the question of macOS. */
export function readEventKitEventsAsync(window: {
  readonly fromMs: number;
  readonly toMs: number;
}): Promise<EventKitReadResult> {
  const helperPath = resolveCalendarHelperPath();
  if (process.platform !== "darwin" || !NodeFS.existsSync(helperPath)) {
    return Promise.resolve({ ok: false, calendars: [], events: [] });
  }
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      helperPath,
      ["--from", String(window.fromMs), "--to", String(window.toMs)],
      {
        encoding: "utf8",
        timeout: READ_TIMEOUT_MS,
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
export type EventKitCommand = "create" | "update" | "delete" | "open";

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
}

interface HelperFailure {
  readonly ok: false;
  readonly error: string;
}

interface HelperCommand {
  readonly flag: string;
  readonly payload: object;
  readonly timeoutMs: number;
  readonly cancelOnStop?: boolean | undefined;
}

/** Runs one command of the signed helper, which reads JSON and answers with whether it worked. */
export function runHelperCommand<
  Result extends { readonly ok: boolean; readonly error?: string | undefined },
>(helperPath: string | undefined, command: HelperCommand): Promise<Result | HelperFailure> {
  if (process.platform !== "darwin") {
    return Promise.resolve({ ok: false, error: "not_darwin" });
  }
  if (helperPath === undefined || !NodeFS.existsSync(helperPath)) {
    return Promise.resolve({ ok: false, error: "calendar_helper_missing" });
  }
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn(helperPath, [command.flag], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    if (command.cancelOnStop === true) activeHelperChildren.add(child);
    const chunks: Array<Buffer> = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      activeHelperChildren.delete(child);
      resolve({ ok: false, error: "calendar_helper_timeout" });
    }, command.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", () => {
      clearTimeout(timer);
      activeHelperChildren.delete(child);
      resolve({ ok: false, error: "calendar_helper_spawn_failed" });
    });
    child.on("close", () => {
      clearTimeout(timer);
      activeHelperChildren.delete(child);
      let outcome: Result | HelperFailure = { ok: false, error: "invalid_response" };
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8").trim()) as Result;
        if (typeof parsed.ok === "boolean") {
          outcome = parsed;
        }
      } catch {
        outcome = { ok: false, error: "invalid_response" };
      }
      resolve(outcome);
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(JSON.stringify(command.payload));
  });
}

/** Creates, changes or deletes an event, or shows it in Calendar.app. */
export function runEventKitCommandAsync(
  helperPath: string | undefined,
  op: EventKitCommand,
  payload: EventKitWritePayload,
): Promise<EventKitWriteResult> {
  return runHelperCommand<EventKitWriteResult>(helperPath, {
    flag: `--${op}`,
    payload,
    timeoutMs: WRITE_TIMEOUT_MS,
  });
}

/** Lets macOS ask the person whether Airdust may use Calendar. Returns true when access was granted. */
export async function askForCalendarAccess(): Promise<boolean> {
  const result = await runHelperCommand<{ readonly ok: boolean; readonly error?: string }>(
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
