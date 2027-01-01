import type { CalendarAttendeeView, MeetingNowView } from "@airdust/contracts";

import type { Clock } from "../../../ui/behaviour/useClock.ts";
import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { describeCountdown, describeRealStart } from "../../calendar/meeting/meetingTimes.ts";
import type { MediaKind, MediaProblem } from "./useMediaInput.ts";

const NOT_PEOPLE = new Set(["You", "Room"]);

function firstNameOf({ name, email }: CalendarAttendeeView): string {
  const [lastName = "", firstNames = lastName] = (name || email).split(",");
  return firstNames.trim().split(/[\s@]/)[0] ?? name;
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "?";
  const last = parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

/** Everyone else who was invited, the organiser first. */
export function listOthers(event: CalendarEventItem): ReadonlyArray<CalendarAttendeeView> {
  const organizerEmail = event.organizerEmail?.trim().toLowerCase() ?? "";
  const organizerName = event.organizerName?.trim() ?? "";
  const isOrganizer = (person: CalendarAttendeeView) =>
    person.role === "Organizer" ||
    (organizerEmail !== "" && person.email.toLowerCase() === organizerEmail);
  const hasOrganizerInList = event.attendees.some(
    (person) =>
      isOrganizer(person) ||
      (organizerName !== "" && person.name.trim().toLowerCase() === organizerName.toLowerCase()),
  );
  const isOrganizerSelf = organizerName.toLowerCase() === "you" || event.canEdit;
  const extraOrganizer: ReadonlyArray<CalendarAttendeeView> =
    !hasOrganizerInList && !isOrganizerSelf && (organizerName !== "" || organizerEmail !== "")
      ? [
          {
            name: organizerName || organizerEmail,
            email: organizerEmail,
            initials: initialsOf(organizerName || organizerEmail),
            tint: "e",
            role: "Organizer",
            responseStatus: "accepted",
          },
        ]
      : [];
  const listed = event.attendees
    .filter((person) => !NOT_PEOPLE.has(person.role ?? ""))
    .toSorted((a, b) => Number(isOrganizer(b)) - Number(isOrganizer(a)));
  return [...extraOrganizer, ...listed];
}

/** Names who was invited. Who is in the call already is not known, so it says nothing about that. */
export function describeOthers(others: ReadonlyArray<CalendarAttendeeView>): string | undefined {
  const [first, second] = others;
  if (first === undefined) return undefined;
  if (second === undefined) return `With ${firstNameOf(first)}`;
  if (others.length === 2) return `With ${firstNameOf(first)} and ${firstNameOf(second)}`;
  return `With ${firstNameOf(first)} and ${String(others.length - 1)} others`;
}

export function describeStart(
  event: CalendarEventItem,
  clock: Clock,
  call?: MeetingNowView["call"],
): string {
  if (event.isCancelled) return "Cancelled";
  const countdown = describeCountdown(event, clock, call);
  const start = countdown.startsWith("In ") ? `Starts in ${countdown.slice(3)}` : countdown;
  if (event.isAllDay) return start;
  return `${start} · ${describeRealStart(event, clock, call) ?? event.timeRange}`;
}

const PROBLEM_WORDS: Readonly<Record<MediaProblem, (kind: MediaKind) => string>> = {
  blocked: (kind) => `Airdust may not use the ${kind}`,
  missing: (kind) => `No ${kind} found`,
  busy: (kind) => `Another app holds the ${kind}`,
  failed: (kind) => `The ${kind} did not turn on`,
};

export function describeProblem(kind: MediaKind, problem: MediaProblem): string {
  return PROBLEM_WORDS[problem](kind);
}
