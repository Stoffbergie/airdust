// @effect-diagnostics globalDate:off
import { type MailAddress, requireMailAddresses } from "@airdust/shared/mail/mailAddresses";

import { sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { describeOwnWhen } from "../../../outbox/calendar/mailMeetingText.ts";
import { insertAgentDraft } from "./agentDraftRow.ts";
import { describeRecipients } from "./AgentReplyDraft.ts";
import { type DraftEvent, findInviteRoute, type InviteRoute } from "./draftEvent.ts";

const DAY_MS = 24 * 60 * 60_000;

/** A new event that a connection wants in a calendar. */
export interface EventRequest {
  readonly connectionId: string;
  /** The accounts the connection may write drafts in. */
  readonly allowedIds: ReadonlyArray<string>;
  readonly calendarId: string;
  readonly title: string;
  readonly notes: string;
  /** The mail addresses of who is invited. */
  readonly people: string;
  readonly event: Omit<DraftEvent, "senderId" | "changes">;
  /** Whether it goes out without being looked at. */
  readonly isSentUnseen?: boolean | undefined;
}

/** A new event, as a connection gives it. */
export type NewEvent = Omit<EventRequest, "connectionId" | "allowedIds" | "isSentUnseen">;

/** An event that now waits for the person, or why there is none. */
export type DraftEventOutcome =
  | {
      readonly ok: true;
      readonly id: string;
      readonly accountId: string;
      readonly subject: string;
      readonly people: ReadonlyArray<string>;
    }
  | {
      readonly ok: false;
      readonly problem: "notAllowedHere" | "badAddress" | "noTeams" | "noInvites" | "whichSender";
    }
  | {
      readonly ok: false;
      readonly problem: "alreadyWaiting" | "alreadySent";
      /** The event it wrote before, so that it can ask what became of that one. */
      readonly id: string;
    };

/** Reads only the addresses. A name that a connection makes up could hide whose address it is. */
function readGuests(people: string): ReadonlyArray<MailAddress> | undefined {
  if (people === "") return [];
  try {
    return requireMailAddresses(people).map(({ address }) => ({ name: "", address }));
  } catch {
    return undefined;
  }
}

/**
 * Takes the account that invites from the calendar, or the only one of several that the connection
 * may write from. Otherwise it is not clear which one is meant, and the person chooses.
 */
function findSender(route: InviteRoute, { allowedIds }: EventRequest): string | undefined {
  if (route.kind === "teams" || route.choices.length === 0) return route.accountId;
  const allowed = route.choices.filter((id) => allowedIds.includes(id));
  return allowed.length === 1 ? allowed[0] : undefined;
}

function readAddress(store: StoreDb, accountId: string | undefined): string {
  const account = sqlGet<{ readonly address: string }>(
    store.db,
    `SELECT address FROM accounts WHERE id = ?`,
    accountId ?? "",
  );
  return account?.address ?? "";
}

/**
 * Finds the same event of a connection that still waits, for one that lost the answer. It is the
 * same one when the person chose another account to invite from meanwhile.
 */
export function findWaiting(
  store: StoreDb,
  request: Pick<EventRequest, "connectionId" | "calendarId" | "title" | "notes">,
  { toJson, eventJson }: { readonly toJson: string; readonly eventJson: string },
): string | undefined {
  return sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT d.inbox_id AS id FROM drafts d JOIN inbox_items i ON i.id = d.inbox_id
     WHERE d.agent_id = ? AND d.account_id = ? AND d.kind = 'event' AND d.subject = ?
       AND d.closing_text = ? AND d.to_json = ?
       AND json_remove(d.event_json, '$.senderId') = json_remove(?, '$.senderId')
       AND d.state = 'pending_review' AND i.state IN ('open', 'snoozed') LIMIT 1`,
    request.connectionId,
    request.calendarId,
    request.title,
    request.notes,
    toJson,
    eventJson,
  )?.id;
}

/** Finds an event with this title and start that still waits, also when the person changed it. */
function findSameWaiting(
  store: StoreDb,
  { connectionId, calendarId, title, event }: EventRequest,
): string | undefined {
  return sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT d.inbox_id AS id FROM drafts d JOIN inbox_items i ON i.id = d.inbox_id
     WHERE d.agent_id = ? AND d.account_id = ? AND d.kind = 'event' AND d.subject = ?
       AND d.event_json ->> '$.startAt' = ?
       AND d.state = 'pending_review' AND i.state IN ('open', 'snoozed') LIMIT 1`,
    connectionId,
    calendarId,
    title,
    event.startAt,
  )?.id;
}

/**
 * Finds an event with this title and start that a connection queued in the last day, that still has
 * to go out, or that was given up while it exists or may exist. One that lost the answer tries
 * again, and people would be invited twice. What the person stopped counts as well.
 */
function findSameQueued(
  store: StoreDb,
  { connectionId, calendarId, title, event }: EventRequest,
): string | undefined {
  return sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT d.inbox_id AS id FROM outbox o JOIN drafts d ON d.id = o.payload_json ->> '$.draftId'
     WHERE d.agent_id = ? AND d.account_id = ? AND d.kind = 'event'
       AND coalesce(o.payload_json ->> '$.meeting.title', d.subject) = ?
       AND coalesce(o.payload_json ->> '$.meeting.startAt', d.event_json ->> '$.startAt') = ?
       AND (o.created_at > ? OR o.state NOT IN ('confirmed', 'cancelled')
         OR o.payload_json ->> '$.heldAs' = 'uncertain'
         OR (o.state = 'cancelled' AND o.payload_json ->> '$.made' IS NOT NULL))
     ORDER BY o.created_at DESC LIMIT 1`,
    connectionId,
    calendarId,
    title,
    event.startAt,
    Date.now() - DAY_MS,
  )?.id;
}

type EventProblem = Exclude<
  Extract<DraftEventOutcome, { readonly ok: false }>["problem"],
  "alreadyWaiting" | "alreadySent"
>;

interface EventInvite {
  readonly senderAddress: string;
  readonly guests: ReadonlyArray<MailAddress>;
  /** The account that invites them. */
  readonly senderId?: string | undefined;
}

/** Finds who the event invites and from which account, or why the calendar cannot do that. */
function planInvite(store: StoreDb, request: EventRequest): EventInvite | EventProblem {
  const asked = readGuests(request.people);
  if (asked === undefined) return "badAddress";
  const route = findInviteRoute(store.db, request.calendarId);
  if (request.event.withCall && route?.kind !== "teams") return "noTeams";
  if (route === undefined) {
    return asked.length > 0 ? "noInvites" : { senderAddress: "", guests: [] };
  }
  const senderId = findSender(route, request);
  if (senderId === undefined && asked.length > 0 && request.isSentUnseen === true) {
    return "whichSender";
  }
  const senderAddress = readAddress(store, senderId);
  return {
    senderAddress,
    guests: asked.filter(({ address }) => address.toLowerCase() !== senderAddress.toLowerCase()),
    senderId,
  };
}

/** Leaves a new event waiting for the person. Nobody is invited before they approve it. */
export function createAgentEventDraft(store: StoreDb, request: EventRequest): DraftEventOutcome {
  const { connectionId, calendarId, title, notes, event } = request;
  if (!request.allowedIds.includes(calendarId)) return { ok: false, problem: "notAllowedHere" };
  const invite = planInvite(store, request);
  if (typeof invite === "string") return { ok: false, problem: invite };
  const { senderAddress, guests, senderId } = invite;
  const toJson = describeRecipients(guests, "b");
  const eventJson = JSON.stringify({ ...event, senderId });
  const people = guests.map(({ address }) => address);
  if (request.isSentUnseen === true) {
    const waitingId = findSameWaiting(store, request);
    const queuedId = findSameQueued(store, request);
    if (queuedId !== undefined && queuedId !== waitingId) {
      return { ok: false, problem: "alreadySent", id: queuedId };
    }
    if (waitingId !== undefined) return { ok: false, problem: "alreadyWaiting", id: waitingId };
  }
  const id =
    findWaiting(store, request, { toJson, eventJson }) ??
    insertAgentDraft(store, {
      connectionId,
      accountId: calendarId,
      accountAddress: senderAddress,
      subject: title,
      text: notes,
      preview: [describeOwnWhen(event), notes].join("\n").trim(),
      receiver: people[0] ?? "Calendar",
      toJson,
      eventJson,
    });
  return { ok: true, id, accountId: calendarId, subject: title, people };
}
