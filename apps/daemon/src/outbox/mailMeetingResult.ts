// @effect-diagnostics globalDate:off
import * as Schema from "effect/Schema";

import { findStoredEvent } from "../store/CalendarQueries.ts";
import {
  findMailMeeting,
  forgetMailMeeting,
  isAmong,
  saveMailMeeting,
} from "../store/MailMeetings.ts";
import { MAIL_MEETING_KINDS, MeetingMail } from "../store/meetingPayload.ts";
import { rememberInRow } from "../store/meetingQueue.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { MeetingCalendar } from "./makeCalendarEvent.ts";

const isMail = Schema.is(MeetingMail);

/** How long a cancelled event is still tried to be taken out of the calendar. */
const REMOVE_WITHIN_MS = 2 * 86_400_000;

/** Tells people who were taken off in a mail of their own, right after the others. */
function queueRemoval(store: StoreDb, sent: SentMeeting, mail: MeetingMail): void {
  const payload = {
    target: { eventId: sent.event_id },
    messageId: sent.message_id.replace("@", "-removed@"),
    mail: {
      ...mail,
      method: "CANCEL",
      to: mail.removed.map(({ email }) => email),
      people: mail.removed,
      removed: [],
    },
  };
  const { id } = store.stageOutboxAction({
    opId: `${sent.id}-removed`,
    accountId: sent.account_id,
    accountAddress: sent.account_address,
    kind: MAIL_MEETING_KINDS.removal,
    summary: `Cancel ${mail.content.title}`,
    payload,
  });
  store.db.prepare(`UPDATE outbox SET send_at = created_at WHERE id = ?`).run(id);
}

interface SentMeeting {
  readonly id: string;
  readonly kind: string;
  readonly account_id: string;
  readonly account_address: string;
  readonly payload_json: string;
  readonly event_id: string;
  readonly message_id: string;
}

/** Keeps what people were told once their mail went out, and drops answers to an earlier time. */
export function settleMeetingMail(store: StoreDb, outboxId: string): void {
  const sent = sqlGet<SentMeeting>(
    store.db,
    `SELECT id, kind, account_id, account_address, payload_json,
       payload_json ->> '$.target.eventId' AS event_id,
       payload_json ->> '$.messageId' AS message_id
     FROM outbox WHERE id = ? AND kind IN (?, ?)`,
    outboxId,
    MAIL_MEETING_KINDS.create,
    MAIL_MEETING_KINDS.change,
  );
  const mail = parseJsonSafe<{ readonly mail?: unknown }>(sent?.payload_json ?? "", {}).mail;
  if (sent === undefined || !isMail(mail)) return;
  const { calendarAccountId, eventUid, sequence, timeSequence, content } = mail;
  const told = findMailMeeting(store.db, { accountId: calendarAccountId, icalUid: eventUid });
  const guests = mail.people.map((person) => {
    const known = told?.guests.find((guest) => isAmong([person], guest));
    if (known === undefined) return { ...person, invitedSequence: sequence };
    return told?.timeSequence === timeSequence
      ? known
      : { ...person, invitedSequence: known.invitedSequence };
  });
  store.transaction(() => {
    saveMailMeeting(store.db, {
      inviteUid: mail.inviteUid,
      eventUid,
      calendarAccountId,
      mailAccountId: sent.account_id,
      sequence,
      timeSequence,
      guests,
      content,
    });
    if (mail.removed.length > 0) queueRemoval(store, sent, mail);
  });
  store.bumpRevision();
}

function findEventIdToRemove(
  store: StoreDb,
  row: {
    readonly eventId: string;
    readonly calendarAccountId: string | null;
    readonly eventUid: string | null;
  },
): string | undefined {
  if (findStoredEvent(store.db, row.eventId) !== undefined) return row.eventId;
  if (!row.calendarAccountId || !row.eventUid) return undefined;
  return sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT id FROM calendar_events
     WHERE account_id = ?
       AND (lower(ical_uid) = lower(?) OR instr(lower(ical_uid) || '/rid=', lower(?) || '/rid=') = 1)
     LIMIT 1`,
    row.calendarAccountId,
    row.eventUid,
    row.eventUid,
  )?.id;
}

/** Takes events out of the calendar once the people in them were told that they are off. */
export async function removeCancelledEvents(
  store: StoreDb,
  calendar: MeetingCalendar | undefined,
): Promise<void> {
  if (calendar === undefined || !store.safety.allowCalendarChanges) return;
  const cancelled = sqlAll<{
    readonly id: string;
    readonly eventId: string;
    readonly inviteUid: string | null;
    readonly calendarAccountId: string | null;
    readonly eventUid: string | null;
  }>(
    store.db,
    `SELECT id, payload_json ->> '$.target.eventId' AS eventId,
       payload_json ->> '$.mail.inviteUid' AS inviteUid,
       coalesce(
         payload_json ->> '$.mail.calendarAccountId',
         payload_json ->> '$.target.calendarAccountId'
       ) AS calendarAccountId,
       coalesce(
         payload_json ->> '$.mail.eventUid',
         payload_json ->> '$.target.seriesUid',
         payload_json ->> '$.target.icalUid'
       ) AS eventUid
     FROM outbox
     WHERE kind = ? AND state = 'confirmed' AND updated_at > ?
       AND payload_json ->> '$.isRemoved' IS NULL`,
    MAIL_MEETING_KINDS.cancel,
    Date.now() - REMOVE_WITHIN_MS,
  );
  for (const row of cancelled) {
    const targetId = findEventIdToRemove(store, row);
    if (targetId !== undefined) {
      await calendar.remove(targetId).catch(() => undefined);
    }
    if (findEventIdToRemove(store, row) !== undefined) continue;
    forgetMailMeeting(store.db, row.inviteUid ?? "");
    rememberInRow(store, row.id, "isRemoved", true);
    store.bumpRevision();
  }
}
