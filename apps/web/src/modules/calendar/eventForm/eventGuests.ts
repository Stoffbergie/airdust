import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import type { EventPerson } from "./eventForm.ts";

/** Someone else in the event, with what is worth saying about them. */
export interface EventGuest {
  readonly person: EventPerson;
  readonly note?: "organiser" | "maybe" | "can’t" | undefined;
}

const NOTES: Partial<Record<string, EventGuest["note"]>> = { maybe: "maybe", declined: "can’t" };

function buildMissingOrganizer(
  event: CalendarEventItem,
  ownAddresses: ReadonlyArray<string>,
): EventPerson | undefined {
  const email = event.organizerEmail?.trim() ?? "";
  if (email === "" || event.organizerName === "You") return undefined;
  const lower = email.toLowerCase();
  const self = event.attendees.find(({ role }) => role === "You");
  if (self?.email.toLowerCase() === lower) return undefined;
  if (ownAddresses.some((address) => address.toLowerCase() === lower)) return undefined;
  const name = event.organizerName?.trim() || email;
  return { name, email, ...buildSenderVisual(name) };
}

/** Everyone besides the reader and the rooms, the organiser first. */
export function listGuests(
  event: CalendarEventItem,
  ownAddresses: ReadonlyArray<string> = [],
): ReadonlyArray<EventGuest> {
  const organizerEmail = event.organizerEmail?.toLowerCase() ?? "";
  const others = event.attendees.filter(({ role }) => role !== "You" && role !== "Room");
  const isOrganizer = ({ role, email }: (typeof others)[number]) =>
    role === "Organizer" || (email !== "" && email.toLowerCase() === organizerEmail);
  const guests = others
    .filter((person) => !isOrganizer(person))
    .map((person): EventGuest => ({ person, note: NOTES[person.responseStatus] }));
  const organizer = others.find(isOrganizer) ?? buildMissingOrganizer(event, ownAddresses);
  return organizer === undefined ? guests : [{ person: organizer, note: "organiser" }, ...guests];
}
