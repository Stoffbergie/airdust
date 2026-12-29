import { Face } from "./Face.tsx";
import { LineIcon } from "./LineIcon.tsx";

const PHOTO_SIZES = "(max-width: 900px) 92vw, 56vw";

interface CallPhotoProps {
  readonly className: string;
  readonly person: "you" | "ines";
  readonly alt: string;
  readonly height: number;
}

function CallPhoto({ className, person, alt, height }: CallPhotoProps) {
  return (
    <img
      className={className}
      src={`/images/call-${person}-1500.webp`}
      srcSet={`/images/call-${person}-760.webp 760w, /images/call-${person}-1500.webp 1500w`}
      sizes={PHOTO_SIZES}
      alt={alt}
      width={1500}
      height={height}
      loading="lazy"
      decoding="async"
    />
  );
}

export function CallBand() {
  return (
    <section className="wrap mirror">
      <div className="mirror-copy">
        <div>
          <h2>A quick look in the mirror, then join.</h2>
          <p className="lead">
            Check your hair, your camera and your microphone, then join the Teams call right here.
            Slack huddles, and calls Airdust can’t join itself, open in a window of their own.
          </p>
        </div>
        <div className="callbar">
          <Face person="ines" app="teams" />
          <div aria-live="polite">
            <span id="who">Ines is already in</span>
            <small id="when">Starts in 4 min</small>
          </div>
          <button type="button" className="btn small" id="join">
            Join
          </button>
        </div>
      </div>
      <div className="cam" id="cam">
        <CallPhoto
          className="mine"
          person="you"
          alt="Your camera before the call: a woman in a striped shirt, smiling"
          height={938}
        />
        <CallPhoto className="theirs" person="ines" alt="" height={844} />
        <div className="off">
          <Face person="you" />
        </div>
        <div className="ctl">
          <button type="button" aria-pressed="true" aria-label="Microphone" data-ctl="mic">
            <LineIcon>
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
            </LineIcon>
          </button>
          <button type="button" aria-pressed="true" aria-label="Camera" data-ctl="cam">
            <LineIcon>
              <rect x="3" y="6" width="12" height="12" rx="3" />
              <path d="m15 11 6-3.5v9L15 13" />
            </LineIcon>
          </button>
        </div>
      </div>
    </section>
  );
}
