// @effect-diagnostics globalDate:off
import type { AppliedEvent } from "../../apps/daemon/src/adapters/calendar/eventKitRows.ts";
import { applyEventKitRead } from "../../apps/daemon/src/adapters/calendar/eventKitSync.ts";
import type { StoreDb } from "../../apps/daemon/src/store/StoreDb.ts";
import { describeQuietPass, describeStoring, NOW_MS } from "./measurements.ts";
import type { SpeedMeasurements } from "./speedLimits.ts";
import { WindowQuestions } from "./windowQuestions.ts";
import { countWork } from "./workCounter.ts";

const EVENT_COUNT = 200;
const HOUR_MS = 3_600_000;
const EVENT_EVERY_MS = 4 * HOUR_MS;
const ATTENDEES = 6;
const CALENDAR = {
  accountId: "made-up-calendar",
  calendarId: "work",
  calendarTitle: "Work",
  sourceId: "made-up-calendar",
  sourceTitle: "Tidewell",
  sourceType: "caldav",
  colorHex: "#3366ff",
};

function toEvent(index: number) {
  const startMs = NOW_MS + (index - EVENT_COUNT / 2) * EVENT_EVERY_MS;
  return {
    ...CALENDAR,
    providerEventId: `event-${String(index)}`,
    occurrenceKey: String(startMs),
    icalUid: `event-${String(index)}@tidewell.co`,
    title: `Plan ${String(index)}`,
    notes: "What we want to have done by Friday.",
    startMs,
    endMs: startMs + HOUR_MS,
    isAllDay: false,
    organizerName: "person1",
    organizerEmail: "person1@tidewell.co",
    rsvpStatus: "accepted" as const,
    attendees: Array.from({ length: ATTENDEES }, (_, person) => ({
      name: `person${String(person)}`,
      email: `person${String(person)}@tidewell.co`,
      role: "required",
      responseStatus: "accepted" as const,
    })),
  };
}

/** Counts storing a calendar, reading it again without news, and showing a week of it. */
export async function measureCalendar(store: StoreDb, dataDir: string): Promise<SpeedMeasurements> {
  const read = {
    ok: true,
    calendars: [CALENDAR],
    events: Array.from({ length: EVENT_COUNT }, (_, index) => toEvent(index)),
  };
  const reach = EVENT_COUNT * EVENT_EVERY_MS;
  const options = {
    window: { fromMs: NOW_MS - reach, toMs: NOW_MS + reach },
    applied: new Map<string, AppliedEvent>(),
  };
  const storing = await countWork(store.db, () => applyEventKitRead(store, read, options));
  const quiet = await countWork(store.db, () => applyEventKitRead(store, read, options));
  const window = new WindowQuestions(store, dataDir);
  const fromDateKey = new Date(NOW_MS).toISOString().slice(0, 10);
  const week = await window.ask("showing a week of the calendar", "calendar.listDays", {
    fromDateKey,
    dayCount: 7,
  });
  if (!JSON.stringify(week).includes("Plan ")) throw new Error("The made-up week is empty");
  return {
    ...describeStoring("storing one event", storing, EVENT_COUNT),
    ...describeQuietPass(`reading ${String(EVENT_COUNT)} events without news`, quiet),
    ...window.measured,
  };
}
