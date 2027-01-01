import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, MeetingAskRoute, MeetingAskView } from "@airdust/contracts";
import { isValidEmailAddress } from "@airdust/shared/mail/mailAddresses";

import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import { readDirectMessageIds } from "../../chat/store/people/ChatMembersQuery.ts";
import { queryOwnMailAddresses } from "../../mail/store/ownMail.ts";

/** What a message in the outbox remembers of the question it holds. */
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
  uncertain: "sent",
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
 * The one-to-one chat with the organiser, in an account of the reader that was invited itself and
 * that knows the organiser by this address. None in an account that must be signed in to again.
 */
function findChatRoute(
  db: DatabaseSync,
  organizerEmail: string,
  invited: ReadonlySet<string>,
): MeetingAskRoute | undefined {
  const organizers = sqlAll<{
    readonly accountId: string;
    readonly kind: "teams" | "slack";
    readonly from: string;
    readonly personKey: string;
  }>(
    db,
    `SELECT a.id AS accountId, a.source AS kind,
       COALESCE(NULLIF(self.email, ''), a.address) AS "from",
       p.person_key AS personKey
     FROM accounts a
     LEFT JOIN chat_people self ON self.account_id = a.id AND self.is_self = 1
     JOIN chat_people p ON p.account_id = a.id AND p.is_self = 0 AND p.is_bot = 0
     WHERE a.source IN ('teams', 'slack') AND a.enabled = 1
       AND a.freshness NOT IN ('reconnect_required', 'permission_required', 'unavailable')
       AND COALESCE(NULLIF(self.email, ''), a.address) != ''
       AND lower(p.email) = lower(?)
     ORDER BY a.seq`,
    organizerEmail,
  );
  for (const { accountId, kind, from, personKey } of organizers) {
    if (!isValidEmailAddress(from) || !invited.has(from.toLowerCase())) continue;
    const id = readDirectMessageIds(db, accountId).get(personKey);
    if (id !== undefined) return { kind, id, from };
  }
  return undefined;
}

/**
 * Where the reader can ask the organiser something: in their chat, else from the mailbox that was
 * invited, or the only one there is when the meeting does not say who the reader is. None for a
 * meeting of their own, for an organiser without a mail address, or when that mailbox is switched
 * off, so a question never goes out from an address the organiser did not invite.
 */
export function findAskRoute(
  db: DatabaseSync,
  { organizerEmail, attendees }: Pick<CalendarEventView, "organizerEmail" | "attendees">,
): MeetingAskRoute | undefined {
  if (organizerEmail === undefined || !isValidEmailAddress(organizerEmail)) return undefined;
  if (isOwnAddress(db, organizerEmail)) return undefined;
  const mailboxes = sqlAll<Omit<MeetingAskRoute, "kind"> & { readonly enabled: number }>(
    db,
    `SELECT id, address AS "from", enabled FROM accounts
     WHERE source = 'mail' AND address != '' ORDER BY seq`,
  );
  const reader = attendees.filter((person) => person.role === "You" && person.email !== "");
  const isReaderKnown = reader.length > 0;
  const addresses = new Set(
    (isReaderKnown ? reader : attendees)
      .filter((person) => person.email !== "")
      .map((person) => person.email.toLowerCase()),
  );
  const chat = isReaderKnown ? findChatRoute(db, organizerEmail, addresses) : undefined;
  if (chat !== undefined) return chat;
  const invited = mailboxes.filter((mailbox) => addresses.has(mailbox.from.toLowerCase()));
  const onlyMailbox = !isReaderKnown && mailboxes.length === 1 ? mailboxes : [];
  const mailbox = (invited.length > 0 ? invited : onlyMailbox).find(({ enabled }) => enabled === 1);
  return mailbox && { kind: "mail", id: mailbox.id, from: mailbox.from };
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
    readonly reason: string | null;
  }>(
    db,
    `SELECT id AS outboxId, state, provider_ref AS reason, json_extract(payload_json, '$.meetingAsk.startAt') AS startAt
     FROM outbox
     WHERE kind IN ('mail_new', 'chat_message') AND state != 'cancelled'
       AND json_extract(payload_json, '$.meetingAskSuperseded') IS NOT 1
       AND json_extract(payload_json, '$.meetingAsk.inviteId') = ?
       AND (state IN ('pending_undo', 'dispatching', 'staged_no_send')
         OR json_extract(payload_json, '$.meetingAsk.meetingStartAt') = ?)
     ORDER BY state = 'pending_undo' DESC, state IN ('dispatching', 'staged_no_send') DESC,
       iif(state = 'pending_undo', created_at, -created_at), rowid DESC LIMIT 1`,
    meeting.inviteId,
    meeting.startAt,
  );
  if (row === undefined) return undefined;
  const isLeaving = row.state === "pending_undo" && row.reason === null;
  const state = isLeaving ? "sending" : ASK_STATES[row.state];
  return state && { outboxId: row.outboxId, startAt: row.startAt, state };
}
