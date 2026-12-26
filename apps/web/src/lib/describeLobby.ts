import type { CalendarAttendeeView } from "@airdust/contracts";

import { describeCountdown } from "./meetingTimes.ts";
import type { Clock } from "./useClock.ts";
import type { MediaKind, MediaProblem } from "./useMediaInput.ts";
import type { CalendarEventItem } from "./workspaceTypes.ts";

const NOT_PEOPLE = new Set(["You", "Room"]);

function firstNameOf({ name, email }: CalendarAttendeeView): string {
  const [lastName = "", firstNames = lastName] = (name || email).split(",");
  return firstNames.trim().split(/[\s@]/)[0] ?? name;
}

/** Everyone else who was invited, the organiser first. */
export function listOthers(event: CalendarEventItem): ReadonlyArray<CalendarAttendeeView> {
  const organizer = event.organizerEmail?.toLowerCase();
  const isOrganizer = (person: CalendarAttendeeView) =>
    person.role === "Organizer" || person.email.toLowerCase() === organizer;
  return event.attendees
    .filter((person) => !NOT_PEOPLE.has(person.role ?? ""))
    .toSorted((a, b) => Number(isOrganizer(b)) - Number(isOrganizer(a)));
}

/** Names who was invited. Who is in the call already is not known, so it says nothing about that. */
export function describeOthers(others: ReadonlyArray<CalendarAttendeeView>): string | undefined {
  const [first, second] = others;
  if (first === undefined) return undefined;
  if (second === undefined) return `With ${firstNameOf(first)}`;
  if (others.length === 2) return `With ${firstNameOf(first)} and ${firstNameOf(second)}`;
  return `With ${firstNameOf(first)} and ${String(others.length - 1)} others`;
}

export function describeStart(event: CalendarEventItem, clock: Clock): string {
  const countdown = describeCountdown(event, clock);
  const start = countdown.startsWith("In ") ? `Starts in ${countdown.slice(3)}` : countdown;
  return event.isAllDay ? start : `${start} · ${event.timeRange}`;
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
