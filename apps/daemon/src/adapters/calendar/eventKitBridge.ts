// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

/** One event snapshot returned by the bundled Swift `airdust-calendar-helper` (`EventKit`). */
export interface EventKitExportedEvent {
  readonly accountId: string;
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

/** Invokes the signed Swift `EventKit` helper read-only on macOS; returns empty on non-macOS hosts. */
export function readEventKitEvents(helperPath?: string): Array<EventKitExportedEvent> {
  if (process.platform !== "darwin" || helperPath === undefined || !NodeFS.existsSync(helperPath)) {
    return [];
  }
  const result = NodeChildProcess.spawnSync(helperPath, [], {
    encoding: "utf8",
    timeout: 15_000,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.status !== 0) {
    return [];
  }
  try {
    const parsed = JSON.parse(result.stdout.trim()) as unknown;
    return Array.isArray(parsed) ? (parsed as Array<EventKitExportedEvent>) : [];
  } catch {
    return [];
  }
}
