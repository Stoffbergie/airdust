import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import {
  type CalendarEventView,
  type MeetingCalendarView,
  MeetingProblem,
  type MeetingSendState,
  type MeetingSendView,
  type MeetingView,
} from "@airdust/contracts";
import { isAnswerUnknown } from "@airdust/shared/ownAnswer";

import { CAN_SEND_SERIES } from "../adapters/teams/teamsSeries.ts";
import { WAITING_FOR_NETWORK } from "../outbox/waitReasons.ts";
import {
  CALENDAR_ANSWER_KIND,
  CALENDAR_EVENT_KIND,
  IS_MEETING_SQL,
  isAnswer,
  isChangedOccurrence,
  isMailMeeting,
  isOnlyForCalendar,
  MAIL_MEETING_KINDS,
  MEETING_KINDS,
  type MeetingTarget,
  NEW_MEETING_PREFIX,
  readSeriesUid,
} from "./meetingPayload.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

/** A meeting row of the outbox. */
export interface MeetingOutboxRow {
  readonly id: string;
  readonly account_id: string;
  readonly kind: string;
  readonly state: string;
  readonly provider_ref: string | null;
  readonly payload_json: string;
}

interface TeamsAccount {
  readonly id: string;
  readonly address: string;
}

const SEND_STATES: Record<string, MeetingSendState> = {
  pending_undo: "waiting",
  dispatching: "sending",
  confirmed: "sent",
  staged_no_send: "held",
  failed: "failed",
  uncertain: "uncertain",
};
const SENT_KINDS: Record<string, MeetingSendView["kind"]> = {
  [MEETING_KINDS.answer]: "answer",
  [CALENDAR_ANSWER_KIND]: "answer",
  [MEETING_KINDS.create]: "create",
  [MAIL_MEETING_KINDS.create]: "create",
  [CALENDAR_EVENT_KIND]: "create",
  [MEETING_KINDS.cancel]: "cancel",
  [MAIL_MEETING_KINDS.cancel]: "cancel",
};
const isMeetingProblem = Schema.is(MeetingProblem);

const normalize = (address: string) => address.trim().toLowerCase();

/** The address an event knows the reader by. */
function readOwnAddress(event: CalendarEventView): string {
  const own = event.attendees.find((attendee) => attendee.role === "You")?.email;
  const isOwn = event.canEdit || event.id.startsWith(NEW_MEETING_PREFIX);
  return normalize(own ?? (isOwn ? (event.organizerEmail ?? "") : ""));
}

/**
 * Finds the Teams account that signs in with exactly this address. Someone else of the same company
 * can use this Mac too, so a different address never counts, and neither do two that fit.
 */
function findTeamsAccount(
  accounts: ReadonlyArray<TeamsAccount>,
  address: string,
): TeamsAccount | undefined {
  if (!address.includes("@")) return undefined;
  const fitting = accounts.filter((account) => normalize(account.address) === address);
  return fitting.length === 1 ? fitting[0] : undefined;
}

function listTeamsAccounts(db: DatabaseSync): Array<TeamsAccount> {
  return sqlAll<TeamsAccount>(
    db,
    `SELECT id, address FROM accounts WHERE source = 'teams' AND enabled = 1 AND id LIKE 'teams:%'`,
  );
}

/** What a permission that was taken away in the meantime is called in the outbox. */
const NO_ACCESS_RE = /^(?:account_disabled$|agent_|send_policy_denied$)/;

/** Says what keeps something about an event from going out, or nothing when nothing does. */
export function readMeetingProblem(
  row: Pick<MeetingOutboxRow, "kind" | "state" | "provider_ref">,
): MeetingProblem | undefined {
  if (row.state === "staged_no_send") return "sending_off";
  if (row.state === "pending_undo" && row.provider_ref === WAITING_FOR_NETWORK) return "offline";
  if (row.state !== "failed") return undefined;
  const reason = (row.provider_ref ?? "").replace(/^error:/, "");
  if (isMeetingProblem(reason)) return reason;
  if (NO_ACCESS_RE.test(reason)) return "no_access";
  return isMailMeeting(row.kind) ? "mail" : "refused";
}

/** The same for a new event, which can also fail before the calendar has it. */
export function readNewEventProblem(
  row: Parameters<typeof readMeetingProblem>[0],
  isMade: boolean,
): MeetingProblem | undefined {
  const problem = readMeetingProblem(row);
  return problem === "mail" && !isMade ? "refused" : problem;
}

function describeSend(row: MeetingOutboxRow): MeetingSendView {
  const payload = parseJsonSafe<unknown>(row.payload_json, undefined);
  const answer = isAnswer(payload) ? payload : undefined;
  return {
    outboxId: row.id,
    kind: SENT_KINDS[row.kind] ?? "change",
    state: SEND_STATES[row.state] ?? "uncertain",
    problem: readMeetingProblem(row),
    answer: answer?.answer,
    proposedStartAt: answer?.proposed?.startAt,
    proposedEndAt: answer?.proposed?.endAt,
    isForSeries: answer?.isForSeries,
    isByMail: isMailMeeting(row.kind) || undefined,
    isOnlyInCalendar: isOnlyForCalendar(row.kind) || undefined,
  };
}

/** The newest thing sent for an event that was not taken back. */
export function findLastSend(
  db: DatabaseSync,
  eventId: string,
  match?: Pick<CalendarEventView, "accountId" | "icalUid">,
): MeetingOutboxRow | undefined {
  const byId = sqlGet<MeetingOutboxRow>(
    db,
    `SELECT id, account_id, kind, state, provider_ref, payload_json FROM outbox
     WHERE ${IS_MEETING_SQL} AND state <> 'cancelled'
       AND json_extract(payload_json, '$.target.eventId') = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    eventId,
  );
  if (byId !== undefined || !match?.icalUid) return byId;
  return sqlGet<MeetingOutboxRow>(
    db,
    `SELECT id, account_id, kind, state, provider_ref, payload_json FROM outbox
     WHERE ${IS_MEETING_SQL} AND state <> 'cancelled'
       AND coalesce(
         json_extract(payload_json, '$.meeting.calendarAccountId'),
         json_extract(payload_json, '$.target.calendarAccountId')
       ) = ?
       AND lower(coalesce(
         json_extract(payload_json, '$.made.icalUid'),
         json_extract(payload_json, '$.target.icalUid')
       )) = lower(?)
     ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    match.accountId,
    match.icalUid,
  );
}

/**
 * Whether an answer can go to a whole series: nothing was said about any of its dates yet, and this
 * one is where the series put it. For an answer that is on its way only what was said before it
 * counts.
 */
export function isAnswerForSeries(
  db: DatabaseSync,
  event: Pick<MeetingTarget, "eventId" | "icalUid" | "seriesUid" | "isRecurring" | "rsvpStatus">,
  answerId?: string,
): boolean {
  const isOpen = event.isRecurring && event.rsvpStatus === "pending";
  if (!isOpen || isChangedOccurrence(event.icalUid)) return false;
  const seriesUid = readSeriesUid(event);
  if (seriesUid === "") return false;
  const seriesMark = `${seriesUid}/rid=`;
  const answeredDate = sqlGet(
    db,
    `SELECT 1 FROM calendar_events
     WHERE id <> ? AND rsvp_status <> 'pending' AND instr(lower(ical_uid) || '/rid=', ?) = 1
       AND account_id = (SELECT account_id FROM calendar_events WHERE id = ?)
     UNION ALL
     SELECT 1 FROM outbox
     WHERE kind IN (?, ?) AND state NOT IN ('cancelled', 'failed')
       AND json_extract(payload_json, '$.target.eventId') <> ?
       AND json_extract(payload_json, '$.target.calendarAccountId') =
         (SELECT account_id FROM calendar_events WHERE id = ?)
       AND instr(lower(coalesce(json_extract(payload_json, '$.target.seriesUid'),
         json_extract(payload_json, '$.target.icalUid'))) || '/rid=', ?) = 1
       AND (? IS NULL OR (created_at, rowid) < (SELECT created_at, rowid FROM outbox WHERE id = ?))
     LIMIT 1`,
    event.eventId,
    seriesMark,
    event.eventId,
    MEETING_KINDS.answer,
    CALENDAR_ANSWER_KIND,
    event.eventId,
    event.eventId,
    seriesMark,
    answerId ?? null,
    answerId ?? null,
  );
  return answeredDate === undefined;
}

/** Apple Calendar names no organiser while nobody else is invited. It is the person's own then. */
export function readCalendarAddress(
  db: DatabaseSync,
  event: CalendarEventView,
): string | undefined {
  if (!event.canEdit || event.attendees.some(({ role }) => role !== "You")) return undefined;
  return queryMeetingCalendars(db).find(
    ({ calendarAccountId }) => calendarAccountId === event.accountId,
  )?.address;
}

/** Whether the calendar itself can take an answer. Apple Calendar still refuses some of them. */
const isInviteInCalendar = (event: CalendarEventView, organizer: string): boolean =>
  event.id.startsWith("ek-") &&
  !event.canEdit &&
  organizer !== "" &&
  event.attendees.some(({ role }) => role === "You");

/**
 * What can be done with an event through Teams or its own calendar, and what became of the last
 * thing that was sent.
 */
export function queryMeeting(db: DatabaseSync, event: CalendarEventView): MeetingView {
  const organizer = event.organizerEmail ?? readCalendarAddress(db, event) ?? "";
  const own = readOwnAddress({ ...event, organizerEmail: organizer });
  const account = findTeamsAccount(listTeamsAccounts(db), own);
  const isOrganizer = normalize(organizer) === own;
  const lastSend = findLastSend(db, event.id, event);
  const isOpen = !event.isCancelled && event.isUnsent !== true;
  const canSend = account !== undefined && isOpen;
  const isAnswerable = account !== undefined || isInviteInCalendar(event, organizer);
  const canAnswer = isAnswerable && isOpen && !isOrganizer && !event.past;
  return {
    teamsAccountId: account?.id,
    canAnswer,
    isAnswerForSeries: canAnswer && isAnswerForSeries(db, { ...event, eventId: event.id }),
    isAnswerUnknown: isAnswerUnknown(event),
    canChange: canSend && isOrganizer,
    lastSend: lastSend && describeSend(lastSend),
  };
}

/**
 * Lists the calendar of each Teams account. Invites always arrive in a mailbox's own calendar, so
 * that is the one where the account's address was invited or organised most. What a calendar is
 * called says nothing, because anyone can give it the name of someone else.
 */
export function queryMeetingCalendars(db: DatabaseSync): Array<MeetingCalendarView> {
  const known = sqlAll<{ readonly accountId: string; readonly address: string }>(
    db,
    `SELECT own.account_id AS accountId, lower(own.address) AS address
     FROM (
       SELECT account_id, json_extract(person.value, '$.email') AS address, 1 AS is_invite
       FROM calendar_events, json_each(attendees_json) person
       WHERE json_extract(person.value, '$.role') = 'You'
       UNION ALL
       SELECT account_id, organizer_email, 0 AS is_invite FROM calendar_events
       WHERE can_edit = 1 AND organizer_email <> ''
     ) own JOIN accounts a ON a.id = own.account_id
     WHERE a.source = 'calendar' AND a.enabled = 1
       AND json_extract(a.meta_json, '$.readOnly') IS NOT 1
     GROUP BY 1, 2
     HAVING sum(own.is_invite) > 0 OR max(a.is_personal) = 0
     ORDER BY sum(own.is_invite) DESC, count(*) DESC`,
  );
  const accounts = listTeamsAccounts(db);
  const found = new Map<string, MeetingCalendarView>();
  for (const { accountId, address } of known) {
    const account = findTeamsAccount(accounts, normalize(address));
    if (account === undefined || found.has(account.id)) continue;
    found.set(account.id, {
      calendarAccountId: accountId,
      teamsAccountId: account.id,
      address: account.address,
      canRepeat: CAN_SEND_SERIES,
    });
  }
  return [...found.values()];
}
