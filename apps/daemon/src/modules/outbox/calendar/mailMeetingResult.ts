// @effect-diagnostics globalDate:off
import * as Schema from "effect/Schema";

import { parseJsonSafe, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { findMailMeeting, isAmong, saveMailMeeting } from "../../calendar/store/MailMeetings.ts";
import { MAIL_MEETING_KINDS, MeetingMail } from "../../calendar/store/meetingPayload.ts";

const isMail = Schema.is(MeetingMail);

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
