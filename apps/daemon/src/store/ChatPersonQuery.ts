import type { DatabaseSync } from "node:sqlite";

import type { CalendarAttendeeView, ChatPersonView, ChatSourceId } from "@airdust/contracts";
import { nameCallSignIn } from "@airdust/shared/accountKey";
import { formatClock, timeOnDay } from "@airdust/shared/inboxTime";

import type { ChatContainerMeta } from "../adapters/chatContainerMeta.ts";
import { type CalendarRowSql, listEventRows } from "./CalendarQueries.ts";
import { isBotPersonKey } from "./chatAuthorId.ts";
import { readDirectMessageIds } from "./ChatMembersQuery.ts";
import { type ChatClock, formatChatMoment, formatChatSince } from "./chatTimeLabels.ts";
import { NEW_MEETING_PREFIX } from "./meetingPayload.ts";
import { CAN_START_CHATS_SQL } from "./newChatPeople.ts";
import { isUnknownPersonName } from "./NewChatQuery.ts";
import { readPresenceObservation } from "./peoplePresence.ts";
import { readPersonPictureUrl, SELF_PERSON, toPersonKey } from "./personPictures.ts";
import { DAY_MS, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import { readRepeatedChats, REPEATED_CHATS_SQL } from "./repeatedChats.ts";

const SLACKBOT_KEY = "uslackbot";
const LOOK_AHEAD_MS = 14 * DAY_MS;

interface ContainerRow {
  readonly account_id: string;
  readonly source: ChatSourceId;
  readonly account_address: string;
  readonly account_meta: string;
  readonly can_start_chats: number;
}

interface PersonRow extends ContainerRow {
  readonly name: string | null;
  readonly role: string | null;
  readonly email: string | null;
  readonly is_self: number | null;
  readonly is_bot: number | null;
  readonly avatar_url: string | null;
  readonly presence: string | null;
}

interface DirectMessageRow {
  readonly external_id: string;
  readonly meta_json: string;
}

/** Lists what the person has in their own calendars, earliest first, without cancelled or declined. */
function queryOwnEvents(
  db: DatabaseSync,
  range: { readonly fromMs: number; readonly toMs: number },
): ReadonlyArray<CalendarRowSql> {
  const enabledIds = new Set(
    sqlAll<{ readonly id: string }>(db, `SELECT id FROM accounts WHERE enabled = 1`).map(
      (row) => row.id,
    ),
  );
  return listEventRows(db, { rangeStartMs: range.fromMs, rangeEndMs: range.toMs })
    .filter(
      (row) =>
        enabledIds.has(row.account_id) &&
        row.is_all_day === 0 &&
        row.is_cancelled === 0 &&
        row.is_unsent !== 1 &&
        row.rsvp_status !== "declined",
    )
    .toSorted((a, b) => a.start_at - b.start_at || a.id.localeCompare(b.id));
}

/** Whether someone is at an event. Its organizer need not be on the list of who was asked. */
function isWithPerson(event: CalendarRowSql, email: string): boolean {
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
    (candidate) =>
      candidate.start_at >= clock.nowMs &&
      !candidate.id.startsWith(NEW_MEETING_PREFIX) &&
      isWithPerson(candidate, email),
  );
  if (event === undefined) return undefined;
  return { id: event.id, title: event.title, when: formatChatMoment(event.start_at, clock) };
}

function hasReadableCalendar(db: DatabaseSync): boolean {
  return (
    sqlGet(
      db,
      `SELECT 1 FROM accounts
       WHERE source = 'calendar' AND enabled = 1 AND freshness = 'live'
       LIMIT 1`,
    ) !== undefined
  );
}

/** Says until when the person is free or busy today, from their own calendars. */
function describeOwnDay(db: DatabaseSync, clock: ChatClock): string | undefined {
  if (!hasReadableCalendar(db)) return undefined;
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
  if (row.source !== "slack" || dm === undefined) return undefined;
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
    avatarUrl: readPersonPictureUrl(db, row.account_id, SELF_PERSON) ?? row.avatar_url ?? undefined,
    presence: "unknown",
    ownDay: describeOwnDay(db, clock),
  };
}

/** Teams names a person's older chat after the chat instead of after them. */
function findOlderTeamsDm(
  db: DatabaseSync,
  { source, account_id: accountId }: PersonRow,
  personKey: string,
): string | undefined {
  if (source !== "teams") return undefined;
  return sqlGet<{ readonly dm_id: string }>(
    db,
    `SELECT e.dm_id FROM identity_endpoints e
     JOIN containers c ON c.id = e.dm_id AND c.is_included = 1 AND c.kind = 'dm'
     JOIN chat_members m ON m.container_id = c.id AND m.person_key = ?2
     WHERE e.account_id = ?1 AND e.value_norm LIKE '19:%'
       AND c.external_id LIKE '%@unq.gbl.spaces' LIMIT 1`,
    accountId,
    personKey,
  )?.dm_id;
}

/** Whether the list leaves a chat out, because it shows another copy of it. */
function isLeftOut(db: DatabaseSync, chatId: string): boolean {
  return sqlGet(db, `SELECT 1 FROM (${REPEATED_CHATS_SQL}) WHERE id = ?`, chatId) !== undefined;
}

/** Finds the chat with someone in the account they were mentioned in. */
function findDirectMessage(db: DatabaseSync, row: PersonRow, personKey: string) {
  return (
    readDirectMessageIds(db, row.account_id).get(personKey) ?? findOlderTeamsDm(db, row, personKey)
  );
}

/** Finds the copy of a chat that the list shows, which may be under another account. */
function findShownCopy(db: DatabaseSync, dmId: string | undefined): string | undefined {
  if (dmId === undefined || !isLeftOut(db, dmId)) return dmId;
  return readRepeatedChats(db).get(dmId)?.[0] ?? dmId;
}

const isBotPerson = (row: PersonRow, personKey: string) =>
  row.is_bot === 1 || isBotPersonKey(personKey);

/** Whether New chat lists someone: it leaves out who has no name yet, and apps but for Slackbot. */
function isInNewChat(row: PersonRow, personKey: string): boolean {
  if (row.can_start_chats === 0 || !row.name || isUnknownPersonName(row.name)) return false;
  return personKey === SLACKBOT_KEY || !isBotPerson(row, personKey);
}

function describeOther(
  db: DatabaseSync,
  row: PersonRow,
  personKey: string,
  clock: ChatClock,
): Omit<ChatPersonView, "id" | "name" | "role" | "email" | "isSelf" | "ownDay"> {
  const { account_id: accountId } = row;
  const email = row.email ?? "";
  const dmId = findDirectMessage(db, row, personKey);
  const dm = sqlGet<DirectMessageRow>(
    db,
    `SELECT external_id, meta_json FROM containers WHERE id = ?`,
    dmId ?? "",
  );
  const isBot = isBotPerson(row, personKey);
  const seen = isBot ? undefined : readPresenceObservation(accountId, personKey);
  const awaySinceMs = seen?.awaySinceMs;
  return {
    avatarUrl: readPersonPictureUrl(db, accountId, personKey) ?? row.avatar_url ?? undefined,
    presence: isBot
      ? "unknown"
      : (seen?.presence ?? ((row.presence ?? "unknown") as ChatPersonView["presence"])),
    awaySince: awaySinceMs === undefined ? undefined : formatChatSince(awaySinceMs, clock),
    nextEvent: findNextEventTogether(db, email, clock),
    dmId: findShownCopy(db, dmId),
    canStartChat: isInNewChat(row, personKey),
    callUrl: buildCallUrl(row, email, dm),
    callSignIn: nameCallSignIn({
      id: accountId,
      source: row.source,
      address: row.account_address,
    }),
  };
}

function isOwnAuthorKey(container: ContainerRow, personKey: string): boolean {
  const ownSuffix = container.account_id.toLowerCase().split(":").at(-1) ?? "";
  if (ownSuffix.length === 0) return false;
  const ownAuthorKey = container.source === "teams" ? `8:orgid:${ownSuffix}` : ownSuffix;
  return personKey === ownAuthorKey;
}

function readPersonRow(
  db: DatabaseSync,
  container: ContainerRow,
  personKey: string,
  matchesSelfKey: boolean,
): PersonRow {
  const selfFlag = matchesSelfKey ? 1 : 0;
  const facts = sqlGet<{
    readonly name: string | null;
    readonly role: string | null;
    readonly email: string | null;
    readonly is_self: number | null;
    readonly is_bot: number | null;
  }>(
    db,
    `SELECT name, role, email, is_self, is_bot FROM chat_people
     WHERE account_id = ?1 AND (person_key = ?2 OR (?3 = 1 AND is_self = 1))
     ORDER BY (person_key = ?2) DESC LIMIT 1`,
    container.account_id,
    personKey,
    selfFlag,
  );
  const endpoint = sqlGet<{ readonly avatar_url: string | null; readonly presence: string | null }>(
    db,
    `SELECT
       (SELECT e.avatar_url FROM identity_endpoints e
        WHERE e.account_id = ?1 AND (lower(e.value_norm) = ?2 OR (?3 = 1 AND e.is_self = 1))
          AND e.avatar_url IS NOT NULL
        ORDER BY (lower(e.value_norm) = ?2) DESC LIMIT 1) AS avatar_url,
       (SELECT e.presence FROM identity_endpoints e
        WHERE e.account_id = ?1 AND lower(e.value_norm) = ?2 AND e.presence != 'unknown'
        LIMIT 1) AS presence`,
    container.account_id,
    personKey,
    selfFlag,
  );
  return {
    ...container,
    name: facts?.name ?? null,
    role: facts?.role ?? null,
    email: facts?.email ?? null,
    is_self: facts?.is_self ?? null,
    is_bot: facts?.is_bot ?? null,
    avatar_url: endpoint?.avatar_url ?? null,
    presence: endpoint?.presence ?? null,
  };
}

/** Reads what is known about someone in a conversation. What nobody said is left out. */
export function queryChatPerson(
  db: DatabaseSync,
  person: { readonly channelId: string; readonly personId: string },
  clock: ChatClock,
): ChatPersonView | undefined {
  const personKey = toPersonKey(person.personId);
  const container = sqlGet<ContainerRow>(
    db,
    `SELECT c.account_id, c.source, accounts.meta_json AS account_meta,
            accounts.address AS account_address, ${CAN_START_CHATS_SQL} AS can_start_chats
     FROM containers c JOIN accounts ON accounts.id = c.account_id
     WHERE c.id = ?`,
    person.channelId,
  );
  if (container === undefined) return undefined;
  const matchesSelfKey = isOwnAuthorKey(container, personKey);
  const row = readPersonRow(db, container, personKey, matchesSelfKey);
  const isSelf = row.is_self === 1 || matchesSelfKey;
  return {
    id: personKey,
    name: row.name ?? undefined,
    role: row.role || undefined,
    email: row.email || undefined,
    isSelf,
    ...(isSelf ? describeSelf(db, row, clock) : describeOther(db, row, personKey, clock)),
  };
}
