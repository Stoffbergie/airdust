// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

/** One event snapshot returned by the bundled Swift `airdust-calendar-helper` (`EventKit`). */
export interface EventKitExportedEvent {
  readonly accountId: string;
  readonly sourceTitle?: string | undefined;
  readonly sourceType?: string | undefined;
  readonly calendarId: string;
  readonly calendarTitle: string;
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
  readonly events: Array<EventKitExportedEvent>;
}

/** Invokes the signed Swift `EventKit` helper asynchronously without blocking daemon RPC requests. */
export function readEventKitEventsAsync(helperPath?: string): Promise<EventKitReadResult> {
  if (process.platform !== "darwin" || helperPath === undefined || !NodeFS.existsSync(helperPath)) {
    return Promise.resolve({ ok: false, events: [] });
  }
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      helperPath,
      [],
      { encoding: "utf8", timeout: 15_000, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout) => {
        if (error !== null) {
          resolve({ ok: false, events: [] });
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as unknown;
          if (!Array.isArray(parsed)) {
            resolve({ ok: false, events: [] });
            return;
          }
          resolve({ ok: true, events: parsed as Array<EventKitExportedEvent> });
        } catch {
          resolve({ ok: false, events: [] });
        }
      },
    );
  });
}
