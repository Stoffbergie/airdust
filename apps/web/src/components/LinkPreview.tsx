import type { ChatLinkView } from "@airdust/contracts";

import { toFileUrl } from "../lib/messageFiles.ts";
import { usePictureFailure } from "../lib/usePictureFailure.ts";
import { LinkCard } from "./LinkCard.tsx";

/** The page a message links to: its picture, title and site. */
export function LinkPreview(props: { readonly itemId: string; readonly link: ChatLinkView }) {
  const { url, title, host, pictureId } = props.link;
  const { hasFailed, onError } = usePictureFailure(pictureId && `${url} ${pictureId}`);
  return (
    <LinkCard url={url} className="mb-1 flex h-[72px] items-center gap-[13px] p-2 pr-3.5">
      {pictureId !== undefined && !hasFailed && (
        <img
          src={toFileUrl(props.itemId, pictureId, "preview")}
          alt=""
          loading="lazy"
          decoding="async"
          onError={onError}
          className="h-14 w-[92px] shrink-0 rounded-[8px] bg-ink/6 object-cover"
        />
      )}
      <span className="min-w-0 first:pl-1.5">
        <span className="block truncate font-semibold text-ink">{title}</span>
        <span className="block truncate text-[13px] text-ink-muted">{host}</span>
      </span>
    </LinkCard>
  );
}
