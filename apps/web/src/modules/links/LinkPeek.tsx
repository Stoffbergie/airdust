import type { ReactNode } from "react";

import { readHost } from "@airdust/shared/links/webAddressNames";

import { PopPanel } from "../../ui/popups/pop-panel.tsx";
import { useSoleCard } from "../chat/conversation/useSoleCard.ts";
import { usePictureFailure } from "../files/usePictureFailure.ts";
import { MESSAGE_LINK } from "./ExternalLink.tsx";
import { openLink } from "./openLink.ts";
import { toPagePictureUrl, usePagePreview } from "./usePagePreview.ts";

/**
 * A link in a chat message. Pointing at it shows where it goes, with the title and picture of a
 * public page.
 */
export function LinkPeek(props: {
  readonly href: string;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  const { href } = props;
  const { isOpen, isReplaced, setIsOpen } = useSoleCard();
  const preview = usePagePreview(href, isOpen);
  const pictureUrl = preview?.hasPicture === true ? toPagePictureUrl(href) : undefined;
  const { hasFailed, onError } = usePictureFailure(pictureUrl);
  const title = preview?.title ?? readHost(href);
  return (
    <PopPanel
      label={title}
      trigger={
        <a href={href} className={`${MESSAGE_LINK} ${props.className ?? ""}`}>
          {props.children}
        </a>
      }
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      openOnHover
      returnsFocus={!isReplaced}
      onTriggerClick={(event) => {
        event.preventDefault();
        setIsOpen(false);
        openLink(href);
      }}
      side="bottom"
      align="start"
      className="w-[320px] overflow-hidden rounded-[15px]"
    >
      {pictureUrl !== undefined && !hasFailed && (
        <img
          src={pictureUrl}
          alt=""
          decoding="async"
          onError={onError}
          className="block h-[168px] w-full bg-ink/6 object-cover"
        />
      )}
      <div className="px-[15px] pt-3 pb-3.5">
        <p className="line-clamp-2 text-[14.5px] leading-5 font-semibold wrap-break-word text-ink">
          {title}
        </p>
        <p className="mt-[3px] line-clamp-6 text-[13px] leading-[18px] break-all text-ink-muted">
          {href.replace(/^https:\/\//i, "")}
        </p>
      </div>
    </PopPanel>
  );
}
