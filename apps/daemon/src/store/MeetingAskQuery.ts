import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, MeetingAskRoute, MeetingAskView } from "@airdust/contracts";

import { sqlAll, sqlGet } from "./queryRows.ts";

const ASK_STATES: Readonly<Record<string, MeetingAskView["state"]>> = {
  pending_undo: "waiting",
  dispatching: "sending",
  confirmed: "sent",
  staged_no_send: "held",
  failed: "failed",
  uncertain: "uncertain",
};

/** Whether an address belongs to the reader. */
export function isOwnAddress(db: DatabaseSync, address: string): boolean {
  const account = sqlGet(
    db,
    `SELECT 1 FROM accounts WHERE lower(address) = lower(?) LIMIT 1`,
    address,
  );
  return account !== undefined;
}

/**
 * Where the reader can ask the organiser something: the mailbox that was invited, or the only one
 * there is. None for a meeting of their own, or when that mailbox is switched off, so a question
 * never goes out from an address the organiser did not invite.
 */
export function findAskRoute(
  db: DatabaseSync,
  { organizerEmail, attendees }: Pick<CalendarEventView, "organizerEmail" | "attendees">,
): MeetingAskRoute | undefined {
  if (organizerEmail === undefined || isOwnAddress(db, organizerEmail)) return undefined;
  const mailboxes = sqlAll<MeetingAskRoute & { readonly enabled: number }>(
    db,
    `SELECT id, address AS "from", enabled FROM accounts
     WHERE source = 'mail' AND address != '' ORDER BY seq`,
  );
  const addresses = new Set(attendees.map((person) => person.email.toLowerCase()));
  const invited = mailboxes.filter((mailbox) => addresses.has(mailbox.from.toLowerCase()));
  const onlyMailbox = mailboxes.length === 1 ? mailboxes : [];
  const mailbox = (invited.length > 0 ? invited : onlyMailbox).find(({ enabled }) => enabled === 1);
  return mailbox && { id: mailbox.id, from: mailbox.from };
}

/** The last question about this meeting, while the meeting is still at the time it was about. */
export function readMeetingAsk(
  db: DatabaseSync,
  meeting: { readonly inviteId: string; readonly startAt: number },
): MeetingAskView | undefined {
  const row = sqlGet<{
    readonly outboxId: string;
    readonly startAt: number;
    readonly state: string;
  }>(
    db,
    `SELECT id AS outboxId, state, json_extract(payload_json, '$.meetingAsk.startAt') AS startAt
     FROM outbox
     WHERE kind = 'mail_new' AND state != 'cancelled'
       AND json_extract(payload_json, '$.meetingAsk.inviteId') = ?
       AND json_extract(payload_json, '$.meetingAsk.meetingStartAt') = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    meeting.inviteId,
    meeting.startAt,
  );
  const state = row && ASK_STATES[row.state];
  return state && { outboxId: row.outboxId, startAt: row.startAt, state };
}
