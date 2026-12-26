import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, MeetingAskRoute, MeetingAskView } from "@airdust/contracts";
import { isValidEmailAddress } from "@airdust/shared/mailAddresses";

import { queryOwnMailAddresses } from "./ownMail.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";

/** What a mail in the outbox remembers of the question it holds. */
export interface MeetingAskDetails {
  readonly inviteId: string;
  /** When the meeting was as the question was written. */
  readonly meetingStartAt: number;
  /** The time that is asked for. */
  readonly startAt: number;
}

const ASK_STATES: Readonly<Record<string, MeetingAskView["state"]>> = {
  pending_undo: "waiting",
  dispatching: "sending",
  confirmed: "sent",
  staged_no_send: "held",
  failed: "failed",
  uncertain: "uncertain",
};

/** Whether an address belongs to the reader, also when it is another name for one of theirs. */
export function isOwnAddress(db: DatabaseSync, address: string): boolean {
  const account = sqlGet(
    db,
    `SELECT 1 FROM accounts WHERE lower(address) = lower(?) LIMIT 1`,
    address,
  );
  return account !== undefined || queryOwnMailAddresses(db).has(address.toLowerCase());
}

/**
 * Where the reader can ask the organiser something: the mailbox that was invited, or the only one
 * there is when the meeting does not say who the reader is. None for a meeting of their own, for an
 * organiser without a mail address, or when that mailbox is switched off, so a question never goes
 * out from an address the organiser did not invite.
 */
export function findAskRoute(
  db: DatabaseSync,
  { organizerEmail, attendees }: Pick<CalendarEventView, "organizerEmail" | "attendees">,
): MeetingAskRoute | undefined {
  if (organizerEmail === undefined || !isValidEmailAddress(organizerEmail)) return undefined;
  if (isOwnAddress(db, organizerEmail)) return undefined;
  const mailboxes = sqlAll<MeetingAskRoute & { readonly enabled: number }>(
    db,
    `SELECT id, address AS "from", enabled FROM accounts
     WHERE source = 'mail' AND address != '' ORDER BY seq`,
  );
  const reader = attendees.filter((person) => person.role === "You" && person.email !== "");
  const isReaderKnown = reader.length > 0;
  const addresses = new Set(
    (isReaderKnown ? reader : attendees).map((person) => person.email.toLowerCase()),
  );
  const invited = mailboxes.filter((mailbox) => addresses.has(mailbox.from.toLowerCase()));
  const onlyMailbox = !isReaderKnown && mailboxes.length === 1 ? mailboxes : [];
  const mailbox = (invited.length > 0 ? invited : onlyMailbox).find(({ enabled }) => enabled === 1);
  return mailbox && { id: mailbox.id, from: mailbox.from };
}

/**
 * The question about this meeting that has not left yet, also when the meeting has another time by
 * now, and of several the one that leaves first. Without one it is the last question about the time
 * the meeting still has.
 */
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
       AND (state IN ('pending_undo', 'dispatching', 'staged_no_send')
         OR json_extract(payload_json, '$.meetingAsk.meetingStartAt') = ?)
     ORDER BY state = 'pending_undo' DESC, state IN ('dispatching', 'staged_no_send') DESC,
       iif(state = 'pending_undo', created_at, -created_at), rowid DESC LIMIT 1`,
    meeting.inviteId,
    meeting.startAt,
  );
  const state = row && ASK_STATES[row.state];
  return state && { outboxId: row.outboxId, startAt: row.startAt, state };
}
