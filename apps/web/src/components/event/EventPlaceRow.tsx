import { MapPin } from "lucide-react";

import { toDateKey } from "../../lib/calendarDates.ts";
import type { EventPlace } from "../../lib/event/eventForm.ts";
import { formatMinute, toMinute } from "../../lib/event/formTimes.ts";
import { findRoomState, offerPlaces } from "../../lib/event/roomTimes.ts";
import { Chip } from "../ui/chip.tsx";
import { ClashLine } from "../ui/clash-line.tsx";
import { FieldRow } from "../ui/field-row.tsx";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";
import { PLACE_ICONS } from "./PlaceIcons.tsx";
import { PlaceSearchField, type PlaceSearchFieldProps } from "./PlaceSearchField.tsx";

const BUSY_COLOR = "var(--flag)";

interface PlaceRowProps extends PlaceSearchFieldProps {
  readonly place: EventPlace | undefined;
  readonly canRemovePlace?: boolean | undefined;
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
        <PlaceSearchField {...props} />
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
