// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, expect, it } from "vite-plus/test";

import { sqlGet } from "../../../store/queryRows.ts";
import { StoreDb } from "../../../store/StoreDb.ts";
import { queryCalendarEvent } from "./CalendarQueries.ts";
import { stageMeetingCancel, stageMeetingChange, stageNewMeeting } from "./MeetingMutations.ts";

const DAY_MS = 86_400_000;
const CALENDAR_ID = "calendar:work";

const tempDirs: Array<string> = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

/** Airdust knows by a meeting in it which Teams account a calendar belongs to. */
function addOwnMeeting(store: StoreDb): void {
  const startAt = Date.now() + 2 * DAY_MS;
  const attendees = [
    { name: "Me", email: "me@example.com", role: "You", initials: "M", tint: "a" },
  ];
  store.db
    .prepare(
      `INSERT INTO calendar_events(id, account_id, source, calendar_id, calendar_label,
         provider_event_id, ical_uid, title, start_at, end_at, day_of_month, start_hour,
         duration_minutes, organizer_name, organizer_email, rsvp_status, rsvp_capability,
         attendees_json, can_edit)
       VALUES ('ek-own', ?, 'calendar', 'work', 'Work', 'ek-own', 'uid-own', 'Review', ?, ?, 1, 9,
         30, 'Me', 'me@example.com', 'accepted', 'teams_native', ?, 1)`,
    )
    .run(CALENDAR_ID, startAt, startAt + 1_800_000, JSON.stringify(attendees));
}

function openStore(): StoreDb {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "airdust-meeting-"));
  tempDirs.push(dir);
  const store = new StoreDb({ dbPath: NodePath.join(dir, "store.sqlite"), allowSend: true });
  store.setSafetyPolicy({ ...store.safety, allowCalendarChanges: true });
  const account = {
    displayName: "Work",
    label: "Work",
    address: "me@example.com",
    isPersonal: false,
    freshness: "live",
    enabled: true,
  } as const;
  store.upsertAccount({ ...account, id: "teams:tenant:me", source: "teams" });
  store.upsertAccount({ ...account, id: CALENDAR_ID, source: "calendar" });
  addOwnMeeting(store);
  return store;
}

it("leaves a new meeting alone while it is not certain that Teams made it", () => {
  const store = openStore();
  const startAt = Date.now() + DAY_MS;
  const { outboxId } = stageNewMeeting(store, {
    sendId: "new",
    calendarAccountId: CALENDAR_ID,
    title: "Kickoff",
    startAt,
    endAt: startAt + 1_800_000,
    isAllDay: false,
    people: [{ name: "Ann", email: "ann@example.com" }],
    withCall: false,
    description: "",
    locationName: "",
    reminderMinutes: null,
  });
  const eventId = "teams-new-new";
  const readEvent = () =>
    queryCalendarEvent(store.db, { id: eventId, nowMs: Date.now(), useUtc: true });
  const setState = (state: string) =>
    store.db.prepare(`UPDATE outbox SET state = ? WHERE id = ?`).run(state, outboxId);

  setState("uncertain");
  const inDoubt = readEvent();
  if (inDoubt === undefined) throw new Error("The new meeting is not shown");
  const change = { sendId: "change", eventId, title: "Other title" };
  const cancel = { sendId: "cancel", eventId };
  expect(() => stageMeetingChange(store, inDoubt, change)).toThrow("has not confirmed");
  expect(() => stageMeetingCancel(store, inDoubt, cancel)).toThrow("has not confirmed");
  expect(sqlGet(store.db, `SELECT count(*) AS count FROM outbox`)).toEqual({ count: 1 });

  setState("confirmed");
  const made = readEvent();
  if (made === undefined) throw new Error("The new meeting is not shown");
  expect(stageMeetingCancel(store, made, cancel).state).toBe("pending_undo");
  store.close();
});
