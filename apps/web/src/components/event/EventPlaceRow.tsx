import { DoorClosed, Link, MapPin } from "lucide-react";
import { type ClipboardEvent, type KeyboardEvent, useId, useState } from "react";

import type { CalendarPlaceView } from "@airdust/contracts";

import { toDateKey } from "../../lib/calendarDates.ts";
import type { EventSpan } from "../../lib/calendarEventTimes.ts";
import { type EventPlace, readLink } from "../../lib/event/eventForm.ts";
import { formatMinute, toMinute } from "../../lib/event/formTimes.ts";
import {
  findRoomState,
  type KnownTimes,
  offerPlaces,
  type OfferedPlace,
  readTypedPlace,
} from "../../lib/event/roomTimes.ts";
import { Chip } from "../ui/chip.tsx";
import { ClashLine } from "../ui/clash-line.tsx";
import { FieldInput, FieldRow } from "../ui/field-row.tsx";
import { HoverGlide } from "../ui/hover-glide.tsx";
import { PickRow } from "../ui/pick-row.tsx";
import { PopPanel } from "../ui/pop-panel.tsx";
import { SoftChoice } from "../ui/soft-choice.tsx";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";

const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };
const BUSY_COLOR = "var(--flag)";

const PLACE_ICONS = {
  place: <MapPin size={17} strokeWidth={1.7} aria-hidden="true" />,
  room: <DoorClosed size={17} strokeWidth={1.7} aria-hidden="true" />,
  link: <Link size={17} strokeWidth={1.8} aria-hidden="true" />,
};

interface PlaceRowProps {
  readonly place: EventPlace | undefined;
  readonly places: ReadonlyArray<CalendarPlaceView>;
  readonly times: EventSpan;
  readonly known: KnownTimes;
  readonly useUtc: boolean;
  /** Whether the event is a Teams call, and whether that can be changed. */
  readonly withCall: boolean;
  readonly canChangeCall: boolean;
  readonly canRemovePlace?: boolean | undefined;
  readonly onChangePlace: (place: EventPlace | undefined) => void;
  readonly onChangeCall: (withCall: boolean) => void;
}

function describeRoom({ room }: OfferedPlace, useUtc: boolean): string | undefined {
  if (room === undefined) return undefined;
  if (room.busyUntil === undefined) return "Free";
  const until = toMinute(room.busyUntil, toDateKey(room.busyUntil, useUtc), useUtc);
  return `Busy until ${formatMinute(until)}`;
}

function describePlaceNote(
  option: OfferedPlace,
  useUtc: boolean,
  needsEmail: boolean,
): string | undefined {
  const where = needsEmail ? (option.place.email ?? option.place.address) : option.place.address;
  const parts = [describeRoom(option, useUtc), where].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

const placeKey = (place: EventPlace) => `${place.name} ${place.email ?? ""} ${place.address ?? ""}`;
const placeLabelKey = ({ name, address }: EventPlace) =>
  `${name.toLowerCase()}\0${(address ?? "").toLowerCase()}`;

function PlaceSuggestions(props: {
  readonly listId: string;
  readonly field: HTMLInputElement | null;
  readonly offered: ReadonlyArray<OfferedPlace>;
  readonly active: number;
  readonly useUtc: boolean;
  readonly onClose: () => void;
  readonly onPick: (place: EventPlace) => void;
}) {
  const counts = new Map<string, number>();
  for (const { place } of props.offered) {
    const key = placeLabelKey(place);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return (
    <PopPanel
      label="Places"
      anchor={props.field}
      className="w-[372px] p-1.5"
      isOpen={props.offered.length > 0}
      onOpenChange={(next) => {
        if (!next && document.activeElement !== props.field) props.onClose();
      }}
    >
      <div id={props.listId} role="listbox" aria-label="Places" className="relative isolate">
        <HoverGlide follows="active" className="rounded-[9px] bg-soft" />
        <HoverGlide rows="button:not([data-active])" className="rounded-[9px] bg-soft" />
        {props.offered.map((option, index) => (
          <PickRow
            key={placeKey(option.place)}
            id={`${props.listId}-${String(index)}`}
            isOption
            label={option.place.name}
            note={describePlaceNote(
              option,
              props.useUtc,
              (counts.get(placeLabelKey(option.place)) ?? 0) > 1,
            )}
            picture={PLACE_ICONS[option.place.kind]}
            isQuiet={option.room?.busyUntil !== undefined}
            isActive={index === props.active}
            onPick={() => props.onPick(option.place)}
          />
        ))}
      </div>
    </PopPanel>
  );
}

function PlaceField(props: PlaceRowProps) {
  const { places, times, known, useUtc, withCall, onChangePlace } = props;
  const [query, setQuery] = useState("");
  const listId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [activeKey, setActiveKey] = useState<string>();
  const [field, setField] = useState<HTMLInputElement | null>(null);
  const offered = isOpen ? offerPlaces({ places, query, times, known }) : [];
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

/** Says that the chosen room is taken, with one that is not. */
function RoomClash(props: PlaceRowProps) {
  const { place, places, times, known, useUtc } = props;
  const room = findRoomState(place?.email, times, known);
  if (room?.busyUntil === undefined) return null;
  const until = toMinute(room.busyUntil, toDateKey(room.busyUntil, useUtc), useUtc);
  const other = offerPlaces({ places, query: "", times, known }).find(
    (option) => option.room !== undefined && option.room.busyUntil === undefined,
  );
  const wayOut = other && {
    label: `Use ${other.place.name}`,
    onClick: () => props.onChangePlace(other.place),
  };
  return (
    <ClashLine
      size="sm"
      color={BUSY_COLOR}
      label={`Busy until ${formatMinute(until)}`}
      wayOut={wayOut}
    />
  );
}

/** Where the event is: a Teams call, a place, a room or a link, or a call and a place together. */
export function EventPlaceRow(props: PlaceRowProps) {
  const { place, withCall } = props;
  return (
    <FieldRow icon={<MapPin size={18} strokeWidth={1.6} />}>
      {withCall && (
        <Chip
          shape="thing"
          picture={<SourceBrandIcon kind="teams" size={18} />}
          removeLabel="Remove the Teams call"
          onRemove={props.canChangeCall ? () => props.onChangeCall(false) : undefined}
        >
          Teams call
        </Chip>
      )}
      {place === undefined ? (
        <PlaceField {...props} />
      ) : (
        <Chip
          shape="thing"
          title={place.url ?? place.address ?? place.name}
          picture={PLACE_ICONS[place.kind]}
          removeLabel={`Remove ${place.name}`}
          onRemove={
            props.canRemovePlace === false ? undefined : () => props.onChangePlace(undefined)
          }
        >
          <span className="truncate">{place.name}</span>
        </Chip>
      )}
      <RoomClash {...props} />
    </FieldRow>
  );
}
