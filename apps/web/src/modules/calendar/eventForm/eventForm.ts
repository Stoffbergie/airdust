import type { CalendarAttachedItem, NewCalendarRepeat } from "@airdust/contracts";
import {
  findCallApp,
  findVideoCallUrl,
  isJoinLinkLocation,
  isLink,
} from "@airdust/shared/calendar/calendarLinks";

import type { AvatarTint, CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { toPlainNotes } from "../event/plainNotes.ts";
import { TEN_MINUTES } from "../event/reminders.ts";
import { type EventSpan, toEditedTimes } from "../views/calendarEventTimes.ts";

/** Someone who is invited, or could be. */
export interface EventPerson {
  readonly name: string;
  readonly email: string;
  readonly initials: string;
  readonly tint: AvatarTint;
  readonly avatarUrl?: string | undefined;
}

/** Where an event is. A link is a call that is held somewhere else than in Teams. */
export interface EventPlace {
  readonly kind: "place" | "room" | "link";
  readonly name: string;
  readonly address?: string | undefined;
  /** The address a room is invited with. */
  readonly email?: string | undefined;
  readonly url?: string | undefined;
}

/** What the event form holds. */
export interface EventForm {
  readonly title: string;
  readonly times: EventSpan;
  readonly accountId: string;
  /** Whether the person chose the calendar. Before that it is the one used last. */
  readonly isCalendarChosen?: boolean | undefined;
  readonly people: ReadonlyArray<EventPerson>;
  /** Who invites them by mail, once the person chose one of several accounts. */
  readonly mailAccountId?: string | undefined;
  readonly place?: EventPlace | undefined;
  /** Left out until the person says so, or when the event has one already. */
  readonly withCall?: boolean | undefined;
  /** Minutes before the start, or null for no reminder. */
  readonly reminderMinutes: number | null;
  readonly repeats?: NewCalendarRepeat | undefined;
  /** Left out until something is attached or taken off. */
  readonly attached?: ReadonlyArray<CalendarAttachedItem> | undefined;
  readonly notes: string;
}

/** What the form is for: an event that exists, or a new one and what it starts from. */
export type EventFormTarget =
  | {
      readonly kind: "existing";
      readonly event: CalendarEventItem;
      readonly filled?: Partial<EventForm> | undefined;
    }
  | NewEventTarget;

export interface NewEventTarget {
  readonly kind: "new";
  /** One that an older version kept in Airdust alone, so it has yet to get a calendar. */
  readonly event?: CalendarEventItem | undefined;
  readonly times: EventSpan;
  readonly accountId: string;
  /** What is known of it already, such as from the message it is made from. */
  readonly filled?: Partial<EventForm> | undefined;
}

const CALL_SERVICES: ReadonlyArray<readonly [host: RegExp, name: string]> = [
  [/(?:^|\.)zoom(?:gov)?\.(?:us|com)$/, "Zoom call"],
  [/^meet\.google\.com$/, "Google Meet call"],
  [/^teams\.(?:microsoft|live|cloud\.microsoft)/, "Teams call"],
  [/\.webex\.com$/, "Webex call"],
];

const TEAMS_PLACE_RE = /^(?:microsoft teams[\w -]*|teams(?: meeting| call)?)$/i;

/** Names a link by the service that holds the call, or by its site. */
export function nameLink(url: string): string {
  if (!URL.canParse(url)) return url;
  const parsed = new URL(url);
  if (parsed.protocol === "mailto:") return parsed.pathname || url;
  const host = parsed.hostname.replace(/^www\./, "");
  return CALL_SERVICES.find(([pattern]) => pattern.test(host))?.[1] ?? (host || url);
}

/** Reads a typed or pasted text as a link, also one that was copied without `https://`. */
export function readLink(text: string): string | undefined {
  const typed = text.trim();
  if (/^https?:\/\/\S+$/i.test(typed)) return typed;
  const looksLikeSite = /^www\.\S+$/i.test(typed) || /^[\w-]+(?:\.[\w-]+)+\/\S*$/.test(typed);
  return looksLikeSite ? `https://${typed}` : undefined;
}

/** The people of an event besides the reader, the organiser and the rooms. */
export function listInvited(event: CalendarEventItem): ReadonlyArray<EventPerson> {
  const organizer = event.organizerEmail?.toLowerCase();
  return event.attendees.filter(
    ({ role, email }) => role === undefined && email !== "" && email.toLowerCase() !== organizer,
  );
}

/** The rooms that are booked for an event. */
export function listRooms(event: CalendarEventItem): ReadonlyArray<EventPerson> {
  return event.attendees.filter(({ role, email }) => role === "Room" && email !== "");
}

function hasTeamsCall(event: CalendarEventItem): boolean {
  return findCallApp(findVideoCallUrl(event)) === "teams";
}

const toRoomPlace = ({ name, email }: EventPerson): EventPlace => ({ kind: "room", name, email });

function matchBookedRoom(
  rooms: ReadonlyArray<EventPerson>,
  lowerName: string,
): EventPerson | undefined {
  const exact = rooms.find((room) => room.name.toLowerCase() === lowerName);
  if (exact !== undefined) return exact;
  return rooms.length === 1 && lowerName.includes(rooms[0]!.name.toLowerCase())
    ? rooms[0]
    : undefined;
}

/** The place of an event. Where that only says it is a Teams call, it is the room, if any. */
export function readPlace(event: CalendarEventItem): EventPlace | undefined {
  const name = event.locationName ?? "";
  const rooms = listRooms(event);
  const isTeamsOnly =
    hasTeamsCall(event) && (isJoinLinkLocation(event) || TEAMS_PLACE_RE.test(name));
  if (name === "" || isTeamsOnly) {
    if (rooms[0] !== undefined) return toRoomPlace(rooms[0]);
    const address = name === "" ? event.locationAddress : undefined;
    return address ? { kind: "place", name: address, address } : undefined;
  }
  const booked = matchBookedRoom(rooms, name.toLowerCase());
  if (booked !== undefined) return toRoomPlace(booked);
  if (isLink(name)) return { kind: "link", name: nameLink(name), url: name };
  return { kind: "place", name, address: event.locationAddress };
}

/** The place as the calendar keeps it. */
export function describePlace(place: EventPlace | undefined): string {
  if (place === undefined) return "";
  const { name, address, url } = place;
  if (url !== undefined) return url;
  return address === undefined || name.includes(address) ? name : `${name}, ${address}`;
}

/** Fills the form with what is known of the event, or with what a new one starts from. */
export function startEventForm(target: EventFormTarget, useUtc: boolean): EventForm {
  const { event } = target;
  const times = target.kind === "existing" ? target.event : target.times;
  return {
    title: event?.title ?? "",
    times: toEditedTimes(times, useUtc),
    accountId: target.kind === "existing" ? target.event.accountId : target.accountId,
    people: event === undefined ? [] : listInvited(event),
    place: event && readPlace(event),
    withCall: event && hasTeamsCall(event),
    reminderMinutes: event === undefined ? TEN_MINUTES : (event.reminderMinutes ?? null),
    notes: toPlainNotes(event?.description ?? ""),
    ...target.filled,
  };
}
