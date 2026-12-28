// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { readDatabaseStamp } from "../unchangedSource.ts";

/** Where macOS keeps the calendar, on this version and the ones before. */
const CALENDAR_DATABASES = [
  ["Library", "Group Containers", "group.com.apple.calendar", "Calendar.sqlitedb"],
  ["Library", "Calendars", "Calendar.sqlitedb"],
].map((parts) => NodePath.join(NodeOS.homedir(), ...parts));

/** Changes whenever macOS has written to the calendar. Nothing when that cannot be told. */
export function readCalendarStamp(): string | undefined {
  try {
    const existing = CALENDAR_DATABASES.filter((path) => NodeFS.existsSync(path));
    return existing.length === 0 ? undefined : readDatabaseStamp(existing);
  } catch {
    return undefined;
  }
}
