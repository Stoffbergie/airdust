import { MapPin } from "lucide-react";
import { useState } from "react";

import { type MapLink, nameMapsApp } from "@airdust/shared/mapLinks";

import { usePictureFailure } from "../lib/usePictureFailure.ts";
import { LinkCard } from "./LinkCard.tsx";

/** Only the one that fits the look of the app is shown, so only that one is loaded. */
const MAPS = [
  { appearance: "light", className: "in-data-[appearance=dark]:hidden" },
  { appearance: "dark", className: "hidden in-data-[appearance=dark]:block" },
];

function toMapUrl({ words, position, near }: MapLink, appearance: string): string {
  const params = new URLSearchParams({ appearance });
  const known = position ?? near;
  if (known !== undefined) params.set("position", known);
  if (position === undefined && words !== undefined) params.set("words", words);
  return `/api/place-map?${params.toString()}`;
}

/** The place on a map in one look, with a pin that waits for the map to get its colour. */
function PlaceMap({ mapUrl, className }: { readonly mapUrl: string; readonly className: string }) {
  const [isLoaded, setIsLoaded] = useState(false);
  const { hasFailed, onError } = usePictureFailure(mapUrl);
  const isDrawn = isLoaded && !hasFailed;
  return (
    <span className={`relative block h-[152px] bg-ink/6 ${className}`}>
      {!hasFailed && (
        <img
          src={mapUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setIsLoaded(true)}
          onError={onError}
          className="h-full w-full object-cover"
        />
      )}
      <MapPin
        size={30}
        strokeWidth={1.5}
        aria-hidden="true"
        className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-full ${
          isDrawn ? "fill-[#e5372b] text-white" : "text-ink-muted"
        }`}
      />
      {isDrawn && (
        <span className="absolute right-1.5 bottom-1.5 rounded-[5px] bg-pane/80 px-1.5 text-[11px] leading-4 font-medium text-ink">
          Apple Maps
        </span>
      )}
    </span>
  );
}

/** The place a message links to, on a small map. */
export function PlacePreview({ place }: { readonly place: MapLink }) {
  const { name = "Place on the map", address } = place;
  return (
    <LinkCard url={place.url} className="mb-1 block">
      {MAPS.map(({ appearance, className }) => (
        <PlaceMap key={appearance} mapUrl={toMapUrl(place, appearance)} className={className} />
      ))}
      <span className="block px-3.5 pt-2.5 pb-3">
        <span className="block truncate font-semibold text-ink">{name}</span>
        <span className="flex gap-3 text-[13px] text-ink-muted">
          {address !== undefined && <span className="min-w-0 flex-1 truncate">{address}</span>}
          <span className="shrink-0">{nameMapsApp(place)}</span>
        </span>
      </span>
    </LinkCard>
  );
}
