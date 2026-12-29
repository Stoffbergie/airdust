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

function toMapUrl({ words, position }: MapLink, appearance: string): string {
  const params = new URLSearchParams({ appearance });
  if (position !== undefined) params.set("position", position);
  else if (words !== undefined) params.set("words", words);
  return `/api/place-map?${params.toString()}`;
}

function PlaceMap({ place }: { readonly place: MapLink }) {
  const [isDrawn, setIsDrawn] = useState(false);
  const { hasFailed, onError } = usePictureFailure(place.url);
  return (
    <span className="relative block h-[152px] bg-ink/6">
      {!hasFailed &&
        MAPS.map(({ appearance, className }) => (
          <img
            key={appearance}
            src={toMapUrl(place, appearance)}
            alt=""
            loading="lazy"
            decoding="async"
            onLoad={() => setIsDrawn(true)}
            onError={onError}
            className={`h-full w-full object-cover ${className}`}
          />
        ))}
      <MapPin
        size={30}
        strokeWidth={1.5}
        aria-hidden="true"
        className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-full ${
          isDrawn && !hasFailed ? "fill-[#e5372b] text-white" : "text-ink-muted"
        }`}
      />
      {isDrawn && !hasFailed && (
        <span className="absolute right-2 bottom-1 text-[11px] leading-4 font-medium text-ink">
          Apple Maps
        </span>
      )}
    </span>
  );
}

/** The place a message links to, on a small map. */
export function PlacePreview({ place }: { readonly place: MapLink }) {
  const [name = "Place on the map", ...address] = place.words?.split(/,\s*/) ?? [];
  return (
    <LinkCard url={place.url} className="mb-1 block">
      <PlaceMap place={place} />
      <span className="block px-3.5 pt-2.5 pb-3">
        <span className="block truncate font-semibold text-ink">{name}</span>
        <span className="flex gap-3 text-[13px] text-ink-muted">
          {address.length > 0 && (
            <span className="min-w-0 flex-1 truncate">{address.join(", ")}</span>
          )}
          <span className="shrink-0">{nameMapsApp(place)}</span>
        </span>
      </span>
    </LinkCard>
  );
}
