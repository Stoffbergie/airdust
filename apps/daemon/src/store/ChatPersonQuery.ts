import type { DatabaseSync } from "node:sqlite";

import type { CalendarAttendeeView, ChatPersonView } from "@airdust/contracts";
import { formatClock, timeOnDay } from "@airdust/shared/inboxTime";

import type { ChatContainerMeta } from "../adapters/chatContainerMeta.ts";
import { readDirectMessageIds } from "./ChatMembersQuery.ts";
import { type ChatClock, formatChatMoment } from "./chatTimeLabels.ts";
import { readLatestPresence } from "./peoplePresence.ts";
import { readPersonPictureUrl, SELF_PERSON, toPersonKey } from "./personPictures.ts";
import { DAY_MS, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

const LOOK_AHEAD_MS = 14 * DAY_MS;

interface PersonRow {
  readonly account_id: string;
  readonly source: "teams" | "slack";
  readonly account_meta: string;
  readonly name: string | null;
  readonly role: string | null;
  readonly email: string | null;
  readonly is_self: number | null;
}

interface DirectMessageRow {
  readonly external_id: string;
  readonly meta_json: string;
}

interface EventRow {
  readonly id: string;
  readonly title: string;
  readonly start_at: number;
  readonly end_at: number;
  readonly organizer_email: string;
  readonly attendees_json: string;
}

const OWN_EVENTS = `SELECT e.id AS id, e.title, e.start_at, e.end_at, e.organizer_email, e.attendees_json
  FROM calendar_events e JOIN accounts a ON a.id = e.account_id AND a.enabled = 1
  WHERE e.start_at < ?2 AND e.end_at > ?1
    AND e.is_all_day = 0 AND e.is_cancelled = 0 AND e.rsvp_status != 'declined'`;

/** Lists what the person has in their own calendars, earliest first, without what they declined. */
function queryOwnEvents(
  db: DatabaseSync,
  range: { readonly fromMs: number; readonly toMs: number },
): ReadonlyArray<EventRow> {
  return sqlAll<EventRow>(
    db,
    `${OWN_EVENTS} AND e.is_long = 0 AND e.start_at >= ?1 - ${String(DAY_MS)}
     UNION ALL
     ${OWN_EVENTS} AND e.is_long = 1
     ORDER BY start_at, id`,
    range.fromMs,
    range.toMs,
  );
}

/** Whether someone is at an event. Its organizer need not be on the list of who was asked. */
function isWithPerson(event: EventRow, email: string): boolean {
  const isPerson = (address: string | undefined) => address?.toLowerCase() === email.toLowerCase();
  const attendees = parseJsonSafe<ReadonlyArray<CalendarAttendeeView>>(event.attendees_json, []);
  const attendee = attendees.find((candidate) => isPerson(candidate.email));
  if (attendee === undefined) return isPerson(event.organizer_email);
  return attendee.responseStatus !== "declined";
}

function findNextEventTogether(
  db: DatabaseSync,
  email: string,
  clock: ChatClock,
): ChatPersonView["nextEvent"] {
  if (email.length === 0) return undefined;
  const range = { fromMs: clock.nowMs, toMs: clock.nowMs + LOOK_AHEAD_MS };
  const event = queryOwnEvents(db, range).find(
    (candidate) => candidate.start_at >= clock.nowMs && isWithPerson(candidate, email),
  );
  if (event === undefined) return undefined;
  return { id: event.id, title: event.title, when: formatChatMoment(event.start_at, clock) };
}

/** Says until when the person is free or busy today, from their own calendars. */
function describeOwnDay(db: DatabaseSync, clock: ChatClock): string {
  const toMs = timeOnDay(clock.nowMs, { dayOffset: 1 }, clock.useUtc);
  const events = queryOwnEvents(db, { fromMs: clock.nowMs, toMs });
  let busyUntilMs = clock.nowMs;
  for (const event of events) {
    if (event.start_at > busyUntilMs) break;
    busyUntilMs = Math.max(busyUntilMs, event.end_at);
  }
  if (busyUntilMs >= toMs) return "Busy for the rest of the day";
  if (busyUntilMs > clock.nowMs) return `Busy until ${formatClock(busyUntilMs, clock.useUtc)}`;
  const [next] = events;
  if (next === undefined) return "Free for the rest of the day";
  return `Free until ${formatClock(next.start_at, clock.useUtc)}`;
}

/** Where Teams or Slack starts a call with someone, when there is a way to say who. */
function buildCallUrl(
  row: PersonRow,
  email: string,
  dm: DirectMessageRow | undefined,
): string | undefined {
  if (row.source === "teams") {
    if (email.length === 0) return undefined;
    return `https://teams.microsoft.com/l/call/0/0?users=${encodeURIComponent(email)}`;
  }
  if (dm === undefined) return undefined;
  const account = parseJsonSafe<{ readonly teamId?: string }>(row.account_meta, {});
  const { workspaceTeamId } = parseJsonSafe<ChatContainerMeta>(dm.meta_json, {});
  const teamId = workspaceTeamId ?? account.teamId;
  return teamId && `https://app.slack.com/huddle/${teamId}/${dm.external_id}`;
}

function describeSelf(
  db: DatabaseSync,
  row: PersonRow,
  clock: ChatClock,
): Pick<ChatPersonView, "avatarUrl" | "presence" | "ownDay"> {
  return {
    avatarUrl: readPersonPictureUrl(db, row.account_id, SELF_PERSON),
    presence: "unknown",
    ownDay: describeOwnDay(db, clock),
  };
}

function describeOther(
  db: DatabaseSync,
  row: PersonRow,
  personKey: string,
  clock: ChatClock,
): Pick<ChatPersonView, "avatarUrl" | "presence" | "nextEvent" | "dmId" | "callUrl"> {
  const { account_id: accountId } = row;
  const email = row.email ?? "";
  const dmId = readDirectMessageIds(db, accountId).get(personKey);
  const dm = sqlGet<DirectMessageRow>(
    db,
    `SELECT external_id, meta_json FROM containers WHERE id = ?`,
    dmId ?? "",
  );
  return {
    avatarUrl: readPersonPictureUrl(db, accountId, personKey),
    presence: readLatestPresence({ accountId, personId: personKey }, dmId) ?? "unknown",
    nextEvent: findNextEventTogether(db, email, clock),
    dmId,
    callUrl: buildCallUrl(row, email, dm),
  };
}

/** Reads what is known about someone in a conversation. What nobody said is left out. */
export function queryChatPerson(
  db: DatabaseSync,
  person: { readonly channelId: string; readonly personId: string },
  clock: ChatClock,
): ChatPersonView | undefined {
  const personKey = toPersonKey(person.personId);
  const row = sqlGet<PersonRow>(
    db,
    `SELECT c.account_id, c.source, a.meta_json AS account_meta, p.name, p.role, p.email, p.is_self
     FROM containers c JOIN accounts a ON a.id = c.account_id
     LEFT JOIN chat_people p ON p.account_id = c.account_id AND p.person_key = ?
     WHERE c.id = ?`,
    personKey,
    person.channelId,
  );
  if (row === undefined) return undefined;
  const isSelf = row.is_self === 1;
  return {
    id: personKey,
    name: row.name ?? undefined,
    role: row.role || undefined,
    email: row.email || undefined,
    isSelf,
    ...(isSelf ? describeSelf(db, row, clock) : describeOther(db, row, personKey, clock)),
  };
}
