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

import { WAITING_FOR_NETWORK } from "../outbox/waitingForNetwork.ts";
import {
  AnswerPayload,
  isChangedOccurrence,
  MEETING_KINDS,
  type MeetingTarget,
  NEW_MEETING_PREFIX,
  toSeriesUid,
} from "./meetingPayload.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

/** A meeting row of the outbox. */
export interface MeetingOutboxRow {
  readonly id: string;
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
const isMeetingProblem = Schema.is(MeetingProblem);
const isAnswerPayload = Schema.is(AnswerPayload);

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

function readProblem(row: MeetingOutboxRow): MeetingProblem | undefined {
  if (row.state === "staged_no_send") return "sending_off";
  if (row.state === "pending_undo" && row.provider_ref === WAITING_FOR_NETWORK) return "offline";
  if (row.state !== "failed") return undefined;
  const reason = (row.provider_ref ?? "").replace(/^error:/, "");
  return isMeetingProblem(reason) ? reason : "refused";
}

function describeSend(row: MeetingOutboxRow): MeetingSendView {
  const kinds = Object.keys(MEETING_KINDS) as Array<keyof typeof MEETING_KINDS>;
  const payload = parseJsonSafe<unknown>(row.payload_json, undefined);
  const answer = isAnswerPayload(payload) ? payload : undefined;
  return {
    outboxId: row.id,
    kind: kinds.find((kind) => MEETING_KINDS[kind] === row.kind) ?? "change",
    state: SEND_STATES[row.state] ?? "uncertain",
    problem: readProblem(row),
    answer: answer?.answer,
    proposedStartAt: answer?.proposed?.startAt,
    proposedEndAt: answer?.proposed?.endAt,
    isForSeries: answer?.isForSeries,
  };
}

/** The newest thing sent for an event that was not taken back. */
export function findLastSend(db: DatabaseSync, eventId: string): MeetingOutboxRow | undefined {
  return sqlGet<MeetingOutboxRow>(
    db,
    `SELECT id, kind, state, provider_ref, payload_json FROM outbox
     WHERE kind LIKE 'teams_meeting_%' AND state <> 'cancelled'
       AND json_extract(payload_json, '$.target.eventId') = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    eventId,
  );
}

/**
 * Whether an answer can go to a whole series: nothing was said about any of its dates yet, and this
 * one is where the series put it. For an answer that is on its way only what was said before it
 * counts.
 */
export function isAnswerForSeries(
  db: DatabaseSync,
  event: Pick<MeetingTarget, "eventId" | "icalUid" | "isRecurring" | "rsvpStatus">,
  answerId?: string,
): boolean {
  const isOpen = event.isRecurring && event.rsvpStatus === "pending";
  if (!isOpen || isChangedOccurrence(event.icalUid)) return false;
  const seriesMark = `${toSeriesUid(event.icalUid)}/rid=`;
  const answeredDate = sqlGet(
    db,
    `SELECT 1 FROM calendar_events
     WHERE id <> ? AND rsvp_status <> 'pending' AND instr(lower(ical_uid) || '/rid=', ?) = 1
       AND account_id = (SELECT account_id FROM calendar_events WHERE id = ?)
     UNION ALL
     SELECT 1 FROM outbox
     WHERE kind = ? AND state NOT IN ('cancelled', 'failed')
       AND json_extract(payload_json, '$.target.eventId') <> ?
       AND json_extract(payload_json, '$.target.calendarAccountId') =
         (SELECT account_id FROM calendar_events WHERE id = ?)
       AND instr(lower(json_extract(payload_json, '$.target.icalUid')) || '/rid=', ?) = 1
       AND (? IS NULL OR (created_at, rowid) < (SELECT created_at, rowid FROM outbox WHERE id = ?))
     LIMIT 1`,
    event.eventId,
    seriesMark,
    event.eventId,
    MEETING_KINDS.answer,
    event.eventId,
    event.eventId,
    seriesMark,
    answerId ?? null,
    answerId ?? null,
  );
  return answeredDate === undefined;
}

/** What can be done with an event through Teams, and what became of the last thing that was sent. */
export function queryMeeting(db: DatabaseSync, event: CalendarEventView): MeetingView {
  const own = readOwnAddress(event);
  const account = findTeamsAccount(listTeamsAccounts(db), own);
  const isOrganizer = normalize(event.organizerEmail ?? "") === own;
  const lastSend = findLastSend(db, event.id);
  const canSend = account !== undefined && !event.isCancelled && event.isUnsent !== true;
  const canAnswer = canSend && !isOrganizer && !event.past;
  return {
    teamsAccountId: account?.id,
    canAnswer,
    isAnswerForSeries: canAnswer && isAnswerForSeries(db, { ...event, eventId: event.id }),
    canChange: canSend && isOrganizer && event.organizerEmail !== undefined,
    lastSend: lastSend && describeSend(lastSend),
  };
}

/**
 * Lists the calendar of each Teams account. Invites always arrive in a mailbox's own calendar, so
 * that is the one where the account's address was invited most. Without any invite it is the one
 * that carries the address itself.
 */
export function queryMeetingCalendars(db: DatabaseSync): Array<MeetingCalendarView> {
  const invited = sqlAll<{ readonly accountId: string; readonly address: string }>(
    db,
    `SELECT e.account_id AS accountId, lower(json_extract(person.value, '$.email')) AS address
     FROM calendar_events e JOIN accounts a ON a.id = e.account_id, json_each(e.attendees_json) person
     WHERE a.enabled = 1 AND json_extract(a.meta_json, '$.readOnly') IS NOT 1
       AND json_extract(person.value, '$.role') = 'You'
     GROUP BY 1, 2 ORDER BY count(*) DESC`,
  );
  const named = sqlAll<{ readonly accountId: string; readonly address: string }>(
    db,
    `SELECT a.id AS accountId, name.value AS address
     FROM accounts a, json_each(json_array(a.address, a.display_name)) name
     WHERE a.source = 'calendar' AND a.enabled = 1
       AND json_extract(a.meta_json, '$.readOnly') IS NOT 1`,
  );
  const accounts = listTeamsAccounts(db);
  const found = new Map<string, MeetingCalendarView>();
  for (const { accountId, address } of [...invited, ...named]) {
    const account = findTeamsAccount(accounts, normalize(address));
    if (account === undefined || found.has(account.id)) continue;
    found.set(account.id, {
      calendarAccountId: accountId,
      teamsAccountId: account.id,
      address: account.address,
    });
  }
  return [...found.values()];
}
