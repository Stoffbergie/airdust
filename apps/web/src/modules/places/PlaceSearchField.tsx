import { type ClipboardEvent, type KeyboardEvent, useId, useState } from "react";

import type { CalendarPlaceView } from "@airdust/contracts";

import { SoftChoice } from "../../ui/controls/soft-choice.tsx";
import { FieldInput } from "../../ui/field-row.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import { type EventPlace, readLink } from "../calendar/eventForm/eventForm.ts";
import { type KnownTimes, readTypedPlace } from "../calendar/times/roomTimes.ts";
import type { EventSpan } from "../calendar/views/calendarEventTimes.ts";
import { PlaceSuggestions } from "./PlaceSuggestions.tsx";
import { usePlaceList } from "./usePlaceList.ts";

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
  const [field, setField] = useState<HTMLInputElement | null>(null);
  const listId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [isComposing, setIsComposing] = useState(false);
  const list = usePlaceList({ places, times, known }, { query, isOpen, isComposing });
  const { offered, active } = list;

  const type = (text: string) => {
    setQuery(text);
    list.letGo();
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
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const step = ARROW_STEPS[event.key];
    if (step !== undefined && offered.length > 0) {
      event.preventDefault();
      list.move(step);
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
        onCompositionStart={() => setIsComposing(true)}
        onCompositionEnd={() => setIsComposing(false)}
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
        search={list.search}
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
