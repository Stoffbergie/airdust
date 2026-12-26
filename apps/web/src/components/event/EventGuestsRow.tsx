import { MessageCircle, Users } from "lucide-react";
import { useState } from "react";

import type { EventGuest } from "../../lib/event/eventGuests.ts";
import { toFirstName } from "../../lib/event/eventPeople.ts";
import { Chip } from "../ui/chip.tsx";
import { FieldRow } from "../ui/field-row.tsx";
import { SoftChoice } from "../ui/soft-choice.tsx";
import { PersonFace } from "./PersonFace.tsx";

const SHOWN_AT_FIRST = 8;

/** Who comes, with their faces, and a way to write to all of them. */
export function EventGuestsRow(props: {
  readonly guests: ReadonlyArray<EventGuest>;
  readonly onMessage?: (() => void) | undefined;
}) {
  const { guests, onMessage } = props;
  const [isShowingAll, setIsShowingAll] = useState(false);
  if (guests.length === 0) return null;
  const isLong = guests.length > SHOWN_AT_FIRST + 1;
  const shown = isLong && !isShowingAll ? guests.slice(0, SHOWN_AT_FIRST) : guests;
  const hiddenCount = guests.length - shown.length;
  return (
    <FieldRow icon={<Users size={18} strokeWidth={1.6} />}>
      {shown.map(({ person, note }) => (
        <Chip
          key={person.email || person.name}
          shape="person"
          title={[person.name, person.email].filter(Boolean).join(", ")}
          picture={<PersonFace person={person} className="h-[26px] w-[26px]" />}
        >
          <span className="truncate">{toFirstName(person)}</span>
          {note !== undefined && (
            <span className="text-[13px] font-normal text-ink-muted">{note}</span>
          )}
        </Chip>
      ))}
      {hiddenCount > 0 && (
        <SoftChoice
          onClick={() => setIsShowingAll(true)}
        >{`${String(hiddenCount)} more`}</SoftChoice>
      )}
      {onMessage !== undefined && (
        <SoftChoice onClick={onMessage}>
          <MessageCircle size={16} strokeWidth={1.7} aria-hidden="true" />
          {guests.length === 1 ? "Message" : "Message everyone"}
        </SoftChoice>
      )}
    </FieldRow>
  );
}
