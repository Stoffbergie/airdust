import { Globe, Play } from "lucide-react";

import { usePictureFailure } from "../lib/usePictureFailure.ts";
import { LinkCard } from "./LinkCard.tsx";

const VIDEO_PAGE =
  /^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?|shorts\/|live\/)|youtu\.be\/|(?:www\.)?vimeo\.com\/\d+(?:[/?#]|$))/i;
const PICTURE_SHAPE = "h-14 w-[92px] shrink-0 rounded-[8px] bg-ink/6";

/** The card of a page: its picture, title and site. It is as high without a picture. */
export function PageCard(props: {
  readonly url: string;
  readonly title: string;
  readonly note: string;
  readonly pictureUrl: string | undefined;
  /** For a picture that is only known later, so that the words stay where they are. */
  readonly keepsPicturePlace?: boolean | undefined;
}) {
  const { url, title, note, pictureUrl } = props;
  const { hasFailed, onError } = usePictureFailure(pictureUrl);
  const hasPicture = pictureUrl !== undefined && !hasFailed;
  return (
    <LinkCard url={url} className="mb-1 flex h-[72px] items-center gap-[13px] p-2 pr-3.5">
      {!hasPicture && props.keepsPicturePlace === true && (
        <span className={`${PICTURE_SHAPE} flex items-center justify-center text-ink-muted`}>
          <Globe size={20} strokeWidth={1.6} aria-hidden="true" />
        </span>
      )}
      {hasPicture && (
        <span className={`${PICTURE_SHAPE} relative overflow-hidden`}>
          <img
            src={pictureUrl}
            alt=""
            loading="lazy"
            decoding="async"
            onError={onError}
            className="size-full object-cover"
          />
          {VIDEO_PAGE.test(url) && (
            <span className="absolute inset-0 m-auto flex size-7 items-center justify-center rounded-full bg-black/60 text-white">
              <Play size={14} aria-hidden="true" className="translate-x-px fill-current" />
            </span>
          )}
        </span>
      )}
      <span className="min-w-0 first:pl-1.5">
        <span className="block truncate font-semibold text-ink">{title}</span>
        <span className="block truncate text-[13px] text-ink-muted">{note}</span>
      </span>
    </LinkCard>
  );
}
