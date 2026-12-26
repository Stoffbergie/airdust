// @effect-diagnostics globalTimers:off
import { toast } from "@ui-sdk/react/toast";
import { Check, Link, MapPin, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { findCallApp, isLink } from "@airdust/shared/calendarLinks";

import { openExternalLink } from "../../lib/desktopHost.ts";
import { type EventPlace, nameLink } from "../../lib/event/eventForm.ts";
import { Chip } from "../ui/chip.tsx";
import { FieldRow } from "../ui/field-row.tsx";
import { SoftChoice } from "../ui/soft-choice.tsx";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";

const COPIED_MS = 1400;

function CopyLink({ url }: { readonly url: string }) {
  const [isCopied, setIsCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      clearTimeout(timerRef.current);
      setIsCopied(true);
      timerRef.current = setTimeout(() => setIsCopied(false), COPIED_MS);
    } catch {
      toast("Could not copy the link");
    }
  };
  return (
    <SoftChoice onClick={() => void copy()}>
      {isCopied ? (
        <Check size={16} strokeWidth={2} aria-hidden="true" />
      ) : (
        <Link size={16} strokeWidth={1.7} aria-hidden="true" />
      )}
      <span role="status">{isCopied ? "Copied" : "Copy link"}</span>
    </SoftChoice>
  );
}

function CallChip({
  callUrl,
  onOpenCall,
}: {
  readonly callUrl: string;
  readonly onOpenCall?: ((url: string) => void) | undefined;
}) {
  const picture =
    findCallApp(callUrl) === "teams" ? (
      <SourceBrandIcon kind="teams" size={18} />
    ) : (
      <Video size={17} strokeWidth={1.7} aria-hidden="true" />
    );
  return (
    <>
      <Chip
        shape="thing"
        title={callUrl}
        onOpen={() => (onOpenCall ? onOpenCall(callUrl) : openExternalLink(callUrl))}
        picture={picture}
      >
        {nameLink(callUrl)}
      </Chip>
      <CopyLink url={callUrl} />
    </>
  );
}

function PlaceChip({ place }: { readonly place: EventPlace }) {
  const address = place.address && place.address !== place.name ? place.address : undefined;
  return (
    <Chip
      shape="thing"
      title={place.url ?? place.address ?? place.name}
      onOpen={place.url === undefined ? undefined : () => openExternalLink(place.url!)}
    >
      <span className="truncate">
        {place.name}
        {address !== undefined && <span className="text-ink-muted"> · {address}</span>}
      </span>
    </Chip>
  );
}

/** Where the event is: the call with its link, and the place or the page that goes with it. */
export function EventCallRow(props: {
  readonly callUrl: string | undefined;
  readonly linkUrl?: string | undefined;
  readonly place: EventPlace | undefined;
  readonly onOpenCall?: ((url: string) => void) | undefined;
}) {
  const { callUrl, place, onOpenCall } = props;
  const shownPlace = place?.url !== undefined && place.url === callUrl ? undefined : place;
  const isExtraLink =
    isLink(props.linkUrl) && props.linkUrl !== callUrl && props.linkUrl !== shownPlace?.url;
  const extraLink = isExtraLink ? props.linkUrl : undefined;
  if (callUrl === undefined && shownPlace === undefined && extraLink === undefined) return null;
  return (
    <FieldRow icon={<MapPin size={18} strokeWidth={1.6} />}>
      {callUrl !== undefined && <CallChip callUrl={callUrl} onOpenCall={onOpenCall} />}
      {shownPlace !== undefined && <PlaceChip place={shownPlace} />}
      {extraLink !== undefined && (
        <Chip
          shape="thing"
          title={extraLink}
          onOpen={() => openExternalLink(extraLink)}
          picture={<Link size={16} strokeWidth={1.7} aria-hidden="true" />}
        >
          <span className="truncate">{nameLink(extraLink)}</span>
        </Chip>
      )}
    </FieldRow>
  );
}
