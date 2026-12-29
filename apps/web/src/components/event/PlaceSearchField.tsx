import { type ClipboardEvent, type KeyboardEvent, useId, useState } from "react";

import type { CalendarPlaceView } from "@airdust/contracts";

import type { EventSpan } from "../../lib/calendarEventTimes.ts";
import { type EventPlace, readLink } from "../../lib/event/eventForm.ts";
import { type KnownTimes, offerPlaces, readTypedPlace } from "../../lib/event/roomTimes.ts";
import { usePlaceSearch } from "../../lib/event/usePlaceSearch.ts";
import { FieldInput } from "../ui/field-row.tsx";
import { SoftChoice } from "../ui/soft-choice.tsx";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";
import { placeKey, PlaceSuggestions } from "./PlaceSuggestions.tsx";

const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };

export interface PlaceSearchFieldProps {
  readonly places: ReadonlyArray<CalendarPlaceView>;
  readonly times: EventSpan;
  readonly known: KnownTimes;
  readonly useUtc: boolean;
  /** Whether the event is a Teams call, and whether that can be changed. */
  readonly withCall: boolean;
  readonly canChangeCall: boolean;
  readonly onChangePlace: (place: EventPlace | undefined) => void;
  readonly onChangeCall: (withCall: boolean) => void;
}

/** Where the event is, as something you type, with the places that fit below it. */
export function PlaceSearchField(props: PlaceSearchFieldProps) {
  const { places, times, known, useUtc, withCall, onChangePlace } = props;
  const [query, setQuery] = useState("");
  const listId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [activeKey, setActiveKey] = useState<string>();
  const [field, setField] = useState<HTMLInputElement | null>(null);
  const search = usePlaceSearch(query);
  const offered = isOpen ? offerPlaces({ places, query, times, known, found: search?.places }) : [];
  const active =
    activeKey === undefined ? -1 : offered.findIndex(({ place }) => placeKey(place) === activeKey);

  const type = (text: string) => {
    setQuery(text);
    setActiveKey(undefined);
    setIsOpen(true);
  };
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text");
    if (query.trim() === "" && readLink(pasted) !== undefined) {
      event.preventDefault();
      onChangePlace(readTypedPlace(pasted, places, { times, known }));
    }
  };
  const pickOnEnter = () => {
    if (active >= 0 && offered[active] !== undefined) {
      onChangePlace(offered[active].place);
      return;
    }
    if (query.trim() !== "") onChangePlace(readTypedPlace(query, places, { times, known }));
  };
  const moveActive = (step: number) => {
    const firstIndex = step > 0 ? 0 : offered.length - 1;
    const next = active >= 0 ? (active + step + offered.length) % offered.length : firstIndex;
    setActiveKey(offered[next] && placeKey(offered[next].place));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const step = ARROW_STEPS[event.key];
    if (step !== undefined && offered.length > 0) {
      event.preventDefault();
      moveActive(step);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      pickOnEnter();
      return;
    }
    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(false);
      return;
    }
    if (event.key === "Backspace" && query === "" && withCall && props.canChangeCall) {
      props.onChangeCall(false);
    }
  };

  return (
    <>
      <FieldInput
        ref={setField}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-label="Where"
        aria-expanded={offered.length > 0}
        aria-controls={listId}
        aria-activedescendant={active >= 0 ? `${listId}-${String(active)}` : undefined}
        placeholder={withCall ? "Add a place" : "Add a place or paste a link"}
        value={query}
        onChange={(event) => type(event.target.value)}
        onPaste={onPaste}
        onFocus={() => setIsOpen(true)}
        onClick={() => setIsOpen(true)}
        onBlur={() => {
          setIsOpen(false);
          if (query.trim() !== "") onChangePlace(readTypedPlace(query, places, { times, known }));
        }}
        onKeyDown={onKeyDown}
      />
      <PlaceSuggestions
        listId={listId}
        field={field}
        offered={offered}
        active={active}
        search={search}
        useUtc={useUtc}
        onClose={() => setIsOpen(false)}
        onPick={onChangePlace}
      />
      {!withCall && props.canChangeCall && query === "" && (
        <SoftChoice onClick={() => props.onChangeCall(true)}>
          <SourceBrandIcon kind="teams" size={18} />
          Teams call
        </SoftChoice>
      )}
    </>
  );
}
