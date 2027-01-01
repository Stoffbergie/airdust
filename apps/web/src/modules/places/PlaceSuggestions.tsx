import { useEffect } from "react";

import type { PlaceSearchAnswer } from "@airdust/contracts";

import { PickRow } from "../../ui/controls/pick-row.tsx";
import { HoverGlide } from "../../ui/hover-glide.tsx";
import { PopPanel } from "../../ui/popups/pop-panel.tsx";
import type { EventPlace } from "../calendar/eventForm/eventForm.ts";
import { toDateKey } from "../calendar/times/calendarDates.ts";
import { formatMinute, toMinute } from "../calendar/times/formTimes.ts";
import { type OfferedPlace, placeKey } from "../calendar/times/roomTimes.ts";
import { PLACE_ICONS } from "./PlaceIcons.tsx";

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

const placeLabelKey = ({ name, address }: EventPlace) =>
  `${name.toLowerCase()}\0${(address ?? "").toLowerCase()}`;

const nameTyped = ({ kind, name }: EventPlace) => (kind === "link" ? name : `Use “${name}”`);

/** Where the places come from, or that they could not be looked up. */
function SearchNote(props: {
  readonly search: PlaceSearchAnswer | undefined;
  readonly offered: ReadonlyArray<OfferedPlace>;
}) {
  const { search, offered } = props;
  if (search === undefined || (search.ok && !offered.some(({ isFound }) => isFound))) return null;
  return (
    <p role="status" className="px-[11px] pt-1.5 pb-1 text-[12.5px] leading-4 text-ink-muted">
      {search.ok ? "Apple Maps" : "Apple Maps does not answer"}
    </p>
  );
}

/** The places to choose from while typing, below the field. */
export function PlaceSuggestions(props: {
  readonly listId: string;
  readonly field: HTMLInputElement | null;
  readonly offered: ReadonlyArray<OfferedPlace>;
  readonly active: number;
  readonly search: PlaceSearchAnswer | undefined;
  readonly useUtc: boolean;
  readonly onClose: () => void;
  readonly onPick: (place: EventPlace) => void;
}) {
  const { listId, active } = props;
  useEffect(() => {
    document.getElementById(`${listId}-${String(active)}`)?.scrollIntoView({ block: "nearest" });
  }, [listId, active]);
  const counts = new Map<string, number>();
  for (const { place } of props.offered) {
    const key = placeLabelKey(place);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return (
    <PopPanel
      label="Places"
      anchor={props.field}
      className="max-h-(--available-height) w-[372px] overflow-y-auto p-1.5"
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
            isStacked
            label={option.isTyped === true ? nameTyped(option.place) : option.place.name}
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
      <SearchNote search={props.search} offered={props.offered} />
    </PopPanel>
  );
}
