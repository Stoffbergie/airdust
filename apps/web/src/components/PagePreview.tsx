import { useRef } from "react";

import { nameAddress, readHost } from "@airdust/shared/webAddressNames";

import { usePagePreview } from "../lib/usePagePreview.ts";
import { PageCard } from "./PageCard.tsx";

/** A public page that nobody described. Its site is known from the link before it is read. */
export function PagePreview({ url }: { readonly url: string }) {
  const cardRef = useRef<HTMLDivElement>(null);
  const preview = usePagePreview(url, cardRef);
  const host = readHost(url);
  const path = nameAddress(url).slice(host.length + 1);
  const pictureUrl = `/api/page-picture?url=${encodeURIComponent(url)}`;
  return (
    <div ref={cardRef}>
      <PageCard
        url={url}
        title={preview?.title ?? host}
        note={preview ? host : path}
        pictureUrl={preview?.hasPicture === true ? pictureUrl : undefined}
        isLoading={preview === undefined}
      />
    </div>
  );
}
