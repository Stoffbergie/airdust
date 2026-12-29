import { usePictureFailure } from "../lib/usePictureFailure.ts";
import { LinkCard } from "./LinkCard.tsx";

const PICTURE_SHAPE = "h-14 w-[92px] shrink-0 rounded-[8px] bg-ink/6";

/** The card of a page: its picture, title and site. It is as high without a picture. */
export function PageCard(props: {
  readonly url: string;
  readonly title: string;
  readonly note: string;
  readonly pictureUrl: string | undefined;
  readonly isLoading?: boolean | undefined;
}) {
  const { url, title, note, pictureUrl } = props;
  const { hasFailed, onError } = usePictureFailure(pictureUrl);
  return (
    <LinkCard url={url} className="mb-1 flex h-[72px] items-center gap-[13px] p-2 pr-3.5">
      {props.isLoading === true && <span className={PICTURE_SHAPE} />}
      {pictureUrl !== undefined && !hasFailed && (
        <img
          src={pictureUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onError={onError}
          className={`${PICTURE_SHAPE} object-cover`}
        />
      )}
      <span className="min-w-0 first:pl-1.5">
        <span className="block truncate font-semibold text-ink">{title}</span>
        <span className="block truncate text-[13px] text-ink-muted">{note}</span>
      </span>
    </LinkCard>
  );
}
