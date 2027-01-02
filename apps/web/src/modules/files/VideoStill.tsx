import { useFileRetries } from "./fileRetries.ts";
import { readVideoFacts, type VideoFacts } from "./videoFacts.ts";

/** Just after the start, as a video often begins with a black picture. */
const STILL_AT = "#t=0.1";

/** The first picture of a video that came without one. Reads no more of the file than that takes. */
export function VideoStill(props: {
  readonly src: string;
  /** Whether it shows the whole picture, and does not fill its place. */
  readonly isWhole?: boolean;
  readonly onFacts?: (facts: VideoFacts) => void;
  readonly onGiveUp?: (() => void) | undefined;
}) {
  const { tries, onError } = useFileRetries(props.src, props.onGiveUp);
  return (
    <video
      key={tries}
      src={`${props.src}${STILL_AT}`}
      preload="metadata"
      muted
      playsInline
      tabIndex={-1}
      aria-hidden="true"
      onLoadedMetadata={({ currentTarget }) => props.onFacts?.(readVideoFacts(currentTarget))}
      onError={onError}
      className={`pointer-events-none h-full w-full ${props.isWhole === true ? "object-contain" : "object-cover"}`}
    />
  );
}
