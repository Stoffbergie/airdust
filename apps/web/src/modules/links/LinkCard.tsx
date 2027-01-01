import type { ReactNode } from "react";

import { removeTracking } from "@airdust/shared/links/webAddressNames";

import { openLink } from "./openLink.ts";

/** A card under a message that opens one of its links. */
export function LinkCard(props: {
  readonly url: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const url = removeTracking(props.url);
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        openLink(url);
      }}
      className={`w-[440px] max-w-full overflow-hidden rounded-[12px] bg-ink/5 text-[14px] leading-[19px] hover:bg-ink/8 ${props.className}`}
    >
      {props.children}
    </a>
  );
}
