// @effect-diagnostics globalDate:off
import { type MailAddress, requireMailAddresses } from "@airdust/shared/mailAddresses";

import { describeOwnWhen } from "../outbox/mailMeetingText.ts";
import { insertAgentDraft } from "./agentDraftRow.ts";
import { describeRecipients } from "./AgentReplyDraft.ts";
import { type DraftEvent, findInviteRoute, type InviteRoute } from "./draftEvent.ts";
import { sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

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
  readonly event: Omit<DraftEvent, "senderId">;
}

/** A new event, as a connection gives it. */
export type NewEvent = Omit<EventRequest, "connectionId" | "allowedIds">;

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
      readonly problem: "notAllowedHere" | "badAddress" | "noTeams" | "noInvites";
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

/** Takes an account the connection may write from, when the calendar leaves a choice. */
function chooseSender(route: InviteRoute, { allowedIds }: EventRequest): string {
  if (route.kind === "teams") return route.accountId;
  return route.choices.find((id) => allowedIds.includes(id)) ?? route.accountId;
}

function readAddress(store: StoreDb, accountId: string | undefined): string {
  const account = sqlGet<{ readonly address: string }>(
    store.db,
    `SELECT address FROM accounts WHERE id = ?`,
    accountId ?? "",
  );
  return account?.address ?? "";
}

/** Finds the same event of a connection that still waits, for one that lost the answer. */
function findWaiting(
  store: StoreDb,
  request: EventRequest,
  { toJson, eventJson }: { readonly toJson: string; readonly eventJson: string },
): string | undefined {
  return sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT d.inbox_id AS id FROM drafts d JOIN inbox_items i ON i.id = d.inbox_id
     WHERE d.agent_id = ? AND d.account_id = ? AND d.kind = 'event' AND d.subject = ?
       AND d.closing_text = ? AND d.to_json = ? AND d.event_json = ?
       AND d.state = 'pending_review' AND i.state IN ('open', 'snoozed') LIMIT 1`,
    request.connectionId,
    request.calendarId,
    request.title,
    request.notes,
    toJson,
    eventJson,
  )?.id;
}

type EventProblem = Extract<DraftEventOutcome, { readonly ok: false }>["problem"];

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
  const senderId = chooseSender(route, request);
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
