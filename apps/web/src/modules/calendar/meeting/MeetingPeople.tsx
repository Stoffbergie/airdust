import { useState } from "react";

import type { CalendarAttendeeView } from "@airdust/contracts";

import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import type { RsvpHorizonView, RsvpStatus } from "../../../workspace/workspaceTypes.ts";

const SHOWN_AT_FIRST = 8;

const ANSWERS: Record<RsvpStatus, string> = {
  accepted: "Going",
  maybe: "Maybe",
  declined: "Can’t come",
  pending: "No answer yet",
  proposed: "Asked for another time",
};

function describeAnswer(person: CalendarAttendeeView, organizerEmail: string | undefined): string {
  const isOrganizer =
    person.role === "Organizer" || person.email.toLowerCase() === organizerEmail?.toLowerCase();
  return isOrganizer ? "Organiser" : ANSWERS[person.responseStatus];
}

function describeCount(count: number): string {
  return count === 1 ? "1 person and you" : `${String(count)} people and you`;
}

/** Everyone else in the meeting, with their answers. */
export function MeetingPeople({
  horizon,
  ownAddress,
}: {
  readonly horizon: RsvpHorizonView;
  readonly ownAddress: string;
}) {
  const [isShowingAll, setIsShowingAll] = useState(false);
  const own = ownAddress.toLowerCase();
  const others = horizon.attendees.filter(
    (person) => person.role !== "You" && person.email.toLowerCase() !== own,
  );
  if (others.length === 0) return null;
  const shown = isShowingAll ? others : others.slice(0, SHOWN_AT_FIRST);
  return (
    <section aria-label="People">
      <h3 className="mb-2 text-[14px] font-medium text-ink-muted">
        {describeCount(others.length)}
      </h3>
      <ul>
        {shown.map((person) => (
          <li key={person.email} className="flex h-11 items-center gap-3">
            <AvatarBadge
              initials={person.initials}
              tint={person.tint}
              avatarUrl={person.avatarUrl}
            />
            <span className="min-w-0 flex-1 truncate text-[14.5px] text-ink" title={person.name}>
              {person.name}
            </span>
            <span className="shrink-0 text-[13.5px] text-ink-muted">
              {describeAnswer(person, horizon.organizerEmail)}
            </span>
          </li>
        ))}
      </ul>
      {shown.length < others.length && (
        <button
          type="button"
          onClick={() => setIsShowingAll(true)}
          className="airdust-press -ml-2.5 h-8 cursor-pointer rounded-[8px] px-2.5 text-[13.5px] font-medium text-ink-muted hover:bg-surface-hover hover:text-ink"
        >
          Show all {others.length}
        </button>
      )}
    </section>
  );
}
