import { useEffect, useState } from "react";

import type { ChatLinkView } from "@airdust/contracts";

import { toFileUrl } from "../lib/messageFiles.ts";
import { openLink } from "../lib/openLink.ts";

/** The page a message links to: its picture, title and site. */
export function LinkPreview(props: { readonly itemId: string; readonly link: ChatLinkView }) {
  const { url, title, host, pictureId } = props.link;
  const pictureKey = pictureId === undefined ? undefined : `${url} ${pictureId}`;
  const [failedKey, setFailedKey] = useState<string | undefined>(undefined);
  useEffect(() => {
    const retry = () => setFailedKey(undefined);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  const showsPicture = pictureId !== undefined && failedKey !== pictureKey;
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
      className="-ml-2 flex w-max max-w-full items-center gap-3 rounded-[10px] py-[7px] pr-3 pl-2 text-[14px] leading-[19px] hover:bg-ink/5"
    >
      {showsPicture && (
        <img
          src={toFileUrl(props.itemId, pictureId, "preview")}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedKey(pictureKey)}
          className="h-11 w-16 shrink-0 rounded-[7px] bg-ink/6 object-cover"
        />
      )}
      <span className="min-w-0">
        <span className="block truncate font-semibold text-ink">{title}</span>
        <span className="block truncate text-[13px] text-ink-muted">{host}</span>
      </span>
    </a>
  );
}
