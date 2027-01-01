// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { readDatabaseStamp } from "../../sync/unchangedSource.ts";

/** Where macOS keeps the calendar, on this version and the ones before. */
const CALENDAR_DATABASES = [
  ["Library", "Group Containers", "group.com.apple.calendar", "Calendar.sqlitedb"],
  ["Library", "Calendars", "Calendar.sqlitedb"],
].map((parts) => NodePath.join(NodeOS.homedir(), ...parts));

/** Where macOS keeps the calendar on this Mac. */
export function listCalendarDatabases(): ReadonlyArray<string> {
  return CALENDAR_DATABASES.filter((path) => NodeFS.existsSync(path));
}

/** Differs as soon as an event, an answer, a reminder or a calendar does, and is quick to read. */
const CALENDAR_CONTENTS_SQL = `
  SELECT
    (SELECT json_array(count(*), total(ROWID), total(last_modified), total(start_date),
       total(end_date), total(status), total(calendar_id), total(hidden)) FROM CalendarItem) AS events,
    (SELECT json_array(count(*), total(ROWID), total(status), total(ROWID * status))
       FROM Participant) AS answers,
    (SELECT json_array(count(*), total(ROWID), total(trigger_interval), total(trigger_date))
       FROM Alarm) AS alarms,
    (SELECT json_group_array(json_array(ROWID, title, color, store_id)) FROM Calendar) AS calendars`;
/** These have no date of their last change, so every value in them counts. */
const REPEAT_TABLES = ["Recurrence", "ExceptionDate"];
const LOCK_WAIT_MS = 100;

/** How long the contents are taken to be the same after a write that changed nothing. */
const SAME_CONTENTS_REST_MS = 45_000;

let lastContents: { readonly fileStamp: string; readonly contents: string } | undefined;
let restsUntilMs = 0;

function readContents(path: string): string {
  const db = new DatabaseSync(path, { readOnly: true, timeout: LOCK_WAIT_MS });
  try {
    const repeats = REPEAT_TABLES.map((table) => sqlAll(db, `SELECT ROWID, * FROM ${table}`));
    const contents = JSON.stringify([sqlGet(db, CALENDAR_CONTENTS_SQL), repeats]);
    return NodeCrypto.hash("sha256", contents);
  } finally {
    db.close();
  }
}

/**
 * Changes whenever something in the calendar did. macOS also writes there all the time without
 * changing anything, so after such a write it rests for a while. Where the contents cannot be read,
 * every write counts as a change. Nothing when neither can be told.
 */
export function readCalendarStamp(): string | undefined {
  try {
    const existing = listCalendarDatabases();
    if (existing.length === 0) return undefined;
    const fileStamp = readDatabaseStamp(existing);
    if (lastContents?.fileStamp === fileStamp) return lastContents.contents;
    if (lastContents !== undefined && performance.now() < restsUntilMs) {
      return lastContents.contents;
    }
    const contents = describeContents(existing, fileStamp);
    const isSame = contents === lastContents?.contents;
    restsUntilMs = isSame ? performance.now() + SAME_CONTENTS_REST_MS : 0;
    lastContents = { fileStamp, contents };
    return contents;
  } catch {
    return undefined;
  }
}

function describeContents(paths: ReadonlyArray<string>, fileStamp: string): string {
  try {
    return paths.map(readContents).join("|");
  } catch {
    return fileStamp;
  }
}
