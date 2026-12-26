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

/** A chat counts only when it is known to be with that address. Names can be shared. */
function findChatWith(db: DatabaseSync, address: string): MeetingAskRoute | undefined {
  return sqlGet<MeetingAskRoute>(
    db,
    `SELECT c.source AS app, c.id, a.label AS "from"
     FROM containers c
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     WHERE c.kind = 'dm' AND c.is_included = 1 AND lower(e.value_norm) = lower(?)
     ORDER BY json_extract(c.meta_json, '$.latestMs') DESC, c.id LIMIT 1`,
    address,
  );
}

/** The mailbox that was invited, or the only one there is. */
function findInvitedMailbox(
  db: DatabaseSync,
  event: CalendarEventView,
): MeetingAskRoute | undefined {
  const mailboxes = sqlAll<MeetingAskRoute>(
    db,
    `SELECT 'mail' AS app, id, address AS "from" FROM accounts
     WHERE source = 'mail' AND enabled = 1 AND address != '' ORDER BY seq`,
  );
  const invited = new Set(event.attendees.map((person) => person.email.toLowerCase()));
  const match = mailboxes.find((mailbox) => invited.has(mailbox.from.toLowerCase()));
  return match ?? (mailboxes.length === 1 ? mailboxes[0] : undefined);
}

/** Where the reader can ask the organiser something. None for a meeting of their own. */
export function findAskRoute(
  db: DatabaseSync,
  event: CalendarEventView,
): MeetingAskRoute | undefined {
  const { organizerEmail } = event;
  if (organizerEmail === undefined || isOwnAddress(db, organizerEmail)) return undefined;
  return findChatWith(db, organizerEmail) ?? findInvitedMailbox(db, event);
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
     WHERE kind IN ('chat_message', 'mail_new') AND state != 'cancelled'
       AND json_extract(payload_json, '$.meetingAsk.inviteId') = ?
       AND json_extract(payload_json, '$.meetingAsk.meetingStartAt') = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    meeting.inviteId,
    meeting.startAt,
  );
  const state = row && ASK_STATES[row.state];
  return state && { outboxId: row.outboxId, startAt: row.startAt, state };
}
