import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";

import { Chip } from "../../../ui/chip.tsx";
import { FieldInput, FieldRow } from "../../../ui/field-row.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { PersonFace } from "../../people/PersonFace.tsx";
import { type KnownPeople, suggestPeople, toFirstName } from "../event/eventPeople.ts";
import type { EventPerson } from "./eventForm.ts";

/** Who comes along, as pills, and the faces of who else could. */
export function EventPeopleRow(props: {
  readonly people: ReadonlyArray<EventPerson>;
  readonly known: KnownPeople;
  readonly onAdd: (person: EventPerson) => void;
  readonly onRemove: (person: EventPerson) => void;
  /** The good times, under the people. */
  readonly children: ReactNode;
}) {
  const { people, onAdd, onRemove } = props;
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const offered = suggestPeople(props.known, people, query);
  const isSearching = query.trim() !== "";

  const add = (person: EventPerson | undefined) => {
    if (person === undefined) return;
    onAdd(person);
    setQuery("");
    field.current?.focus({ preventScroll: true });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" || (event.key === "," && isSearching)) {
      event.preventDefault();
      add(isSearching ? offered[0] : undefined);
    }
    if (event.key === "Escape" && isSearching) {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
    }
    const last = people.at(-1);
    if (event.key === "Backspace" && query === "" && last !== undefined) onRemove(last);
  };

  return (
    <FieldRow icon={<Icon name="users" size="large" />}>
      {people.map((person) => (
        <Chip
          key={person.email}
          shape="person"
          title={`${person.name}, ${person.email}`}
          picture={<PersonFace person={person} className="h-[26px] w-[26px]" />}
          removeLabel={`Remove ${person.name}`}
          onRemove={() => onRemove(person)}
        >
          {toFirstName(person)}
        </Chip>
      ))}
      <FieldInput
        ref={field}
        type="text"
        autoComplete="off"
        aria-label="Add people"
        placeholder={people.length > 0 ? "Add someone" : "Add people"}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <span className="ml-auto flex gap-1">
        {offered.map((person) => (
          <button
            key={person.email}
            type="button"
            title={`${person.name}, ${person.email}`}
            aria-label={`Add ${person.name}`}
            onClick={() => add(person)}
            className={`airdust-press flex h-[34px] cursor-pointer items-center gap-[7px] rounded-[17px] text-[13.5px] font-medium text-ink ${
              isSearching ? "pr-1.5" : ""
            }`}
          >
            <PersonFace person={person} className="h-7 w-7" />
            {isSearching && <span className="max-w-[160px] truncate">{toFirstName(person)}</span>}
          </button>
        ))}
      </span>
      {props.children}
    </FieldRow>
  );
}
