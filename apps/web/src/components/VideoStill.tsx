/** What a video says about itself once its start was read. */
export interface VideoFacts {
  readonly width: number;
  readonly height: number;
  readonly durationMs: number | undefined;
}

/** Just after the start, as a video often begins with a black picture. */
const STILL_AT = "#t=0.1";

/** The first picture of a video that came without one. Reads no more of the file than that takes. */
export function VideoStill(props: {
  readonly src: string;
  readonly onFacts?: (facts: VideoFacts) => void;
  readonly onError?: () => void;
}) {
  return (
    <video
      src={`${props.src}${STILL_AT}`}
      preload="metadata"
      muted
      playsInline
      tabIndex={-1}
      aria-hidden="true"
      onLoadedMetadata={({ currentTarget: { videoWidth, videoHeight, duration } }) =>
        props.onFacts?.({
          width: videoWidth,
          height: videoHeight,
          durationMs: Number.isFinite(duration) ? duration * 1000 : undefined,
        })
      }
      onError={props.onError}
      className="pointer-events-none h-full w-full object-cover"
    />
  );
}
