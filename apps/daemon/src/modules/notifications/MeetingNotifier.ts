// @effect-diagnostics globalDate:off globalTimers:off
import type { CalendarEventView } from "@airdust/contracts";
import { isAttended } from "@airdust/shared/calendar/calendarLayout";
import { findVideoCallUrl, isJoinLinkLocation } from "@airdust/shared/calendar/calendarLinks";
import { writeItemLink } from "@airdust/shared/links/itemLink";

import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { reportSyncError } from "../../sync/syncAllProviders.ts";
import { readCalendarBetween } from "../calendar/store/calendarOfNow.ts";
import { queryOwnMailAddresses } from "../mail/store/ownMail.ts";
import { changeMacNotes } from "./macNotes.ts";
import { loadKept, saveKept } from "./store/NotificationState.ts";

const LOOK_EVERY_MS = 30_000;
const AHEAD_MS = 5 * 60_000;
const LATE_MS = 5 * 60_000;
const KEPT_MS = 24 * 60 * 60_000;
const TOLD_ID = "meeting_notifications";
const ALERT_COUNTS_MS = 60 * 60_000;

/**
 * The organiser of an invite can be missing from its attendees. An event with an organiser can only
 * be changed when that is the person. Without one, an event that the person was asked for and
 * cannot change is of somebody else.
 */
function isWithOthers(event: CalendarEventView, ownAddresses: ReadonlySet<string>): boolean {
  const { attendees, organizerEmail = "" } = event;
  if (attendees.some(({ role }) => role !== "You" && role !== "Room")) return true;
  const organizer = organizerEmail.toLowerCase();
  const self = attendees.find(({ role }) => role === "You");
  if (organizer === "") return self !== undefined && !event.canEdit;
  const isOwn =
    event.canEdit || ownAddresses.has(organizer) || self?.email.toLowerCase() === organizer;
  return !isOwn;
}

function readMeetingId({ icalUid, occurrenceKey, startAt }: CalendarEventView): string {
  return `meeting:${icalUid}:${occurrenceKey}:${String(startAt)}`;
}

/**
 * Has macOS show a meeting five minutes before it starts, when nobody set an alert on it. Events
 * that have one are announced by macOS itself.
 */
export class MeetingNotifier {
  private readonly store: StoreDb;
  private readonly isOn: () => boolean;
  /** When each meeting that was announced starts, kept so that a restart announces none twice. */
  private told: Readonly<Record<string, number>>;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(options: { readonly store: StoreDb; readonly isOn: () => boolean }) {
    this.store = options.store;
    this.isOn = options.isOn;
    this.told = loadKept(options.store, TOLD_ID, {});
  }

  start(): void {
    this.timer = setInterval(() => this.look(), LOOK_EVERY_MS);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /** Takes back at once what no longer goes on. */
  noteChange(): void {
    if (this.listTold().length > 0) this.look();
  }

  private look(): void {
    try {
      const meetings = this.isOn() ? this.listMeetings(Date.now()) : [];
      this.takeBackOthers(new Set(meetings.map(readMeetingId)));
      for (const meeting of meetings) this.tell(meeting);
    } catch (err) {
      reportSyncError("meeting notifications", err);
    }
  }

  /** Those that were announced and did not start long ago, or all once notifications are off. */
  private listTold(): ReadonlyArray<readonly [id: string, startAtMs: number]> {
    const fromMs = this.isOn() ? Date.now() - LATE_MS : 0;
    return Object.entries(this.told).filter(([, startAtMs]) => startAtMs > fromMs);
  }

  private listMeetings(nowMs: number): ReadonlyArray<CalendarEventView> {
    const range = { startMs: nowMs, endMs: nowMs + AHEAD_MS };
    const events = readCalendarBetween(this.store, { mode: "live", nowMs }, range);
    if (events.length === 0) return [];
    const ownAddresses = queryOwnMailAddresses(this.store.db);
    return events.filter(
      (event) =>
        event.startAt > nowMs - LATE_MS &&
        !event.isAllDay &&
        isAttended(event) &&
        (isWithOthers(event, ownAddresses) || findVideoCallUrl(event) !== undefined) &&
        !this.hasOwnAlert(event),
    );
  }

  /** Takes back what was announced and is not among the current ones. It can be announced again. */
  private takeBackOthers(currentIds: ReadonlySet<string>): void {
    const gone = this.listTold().flatMap(([id]) => (currentIds.has(id) ? [] : [id]));
    if (gone.length === 0) return;
    this.keepTold(Object.entries(this.told).filter(([id]) => !gone.includes(id)));
    changeMacNotes({ post: [], remove: gone });
  }

  /** Looks at every copy of the event, since macOS announces each one that has an alert. */
  private hasOwnAlert(event: CalendarEventView): boolean {
    const copyWithAlert = sqlGet(
      this.store.db,
      `SELECT 1 FROM calendar_events
       WHERE ical_uid = ? AND occurrence_key = ? AND is_cancelled = 0
         AND alert_at BETWEEN ? AND ?`,
      event.icalUid,
      event.occurrenceKey,
      event.startAt - ALERT_COUNTS_MS,
      event.startAt,
    );
    return copyWithAlert !== undefined;
  }

  private keepTold(told: ReadonlyArray<readonly [id: string, startAtMs: number]>): void {
    const fromMs = Date.now() - KEPT_MS;
    this.told = Object.fromEntries(told.filter(([, startAtMs]) => startAtMs > fromMs));
    saveKept(this.store, TOLD_ID, this.told);
  }

  private tell(event: CalendarEventView): void {
    const id = readMeetingId(event);
    if (this.told[id] !== undefined) return;
    this.keepTold([...Object.entries(this.told), [id, event.startAt]]);
    const note = {
      id,
      title: event.title,
      subtitle: event.timeRange,
      untilMs: event.startAt + LATE_MS,
      body: isJoinLinkLocation(event) ? undefined : event.locationName,
      link: writeItemLink({ source: "calendar", targetId: event.id }),
    };
    changeMacNotes({ post: [note], remove: [] });
  }
}
