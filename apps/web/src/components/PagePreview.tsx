import { type RefObject, useRef } from "react";

import { nameAddress, readHost } from "@airdust/shared/webAddressNames";

import { useNearView } from "../lib/useNearView.ts";
import { toPagePictureUrl, usePagePreview } from "../lib/usePagePreview.ts";
import { PageCard } from "./PageCard.tsx";

const WINDOW: RefObject<HTMLElement | null> = { current: null };

/** A public page that nobody described. Its site is known from the link before it is read. */
export function PagePreview({ url }: { readonly url: string }) {
  const cardRef = useRef<HTMLDivElement>(null);
  const { wasNear } = useNearView(cardRef, WINDOW);
  const preview = usePagePreview(url, wasNear);
  const host = readHost(url);
  const path = nameAddress(url).split("/").slice(1).join("/");
  return (
    <div ref={cardRef}>
      <PageCard
        url={url}
        title={preview?.title ?? host}
        note={preview ? host : path}
        pictureUrl={preview?.hasPicture === true ? toPagePictureUrl(url) : undefined}
        keepsPicturePlace
      />
    </div>
  );
}
