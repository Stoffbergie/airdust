import { useEffect, useRef } from "react";

/** A camera or a screen, without its sound. */
export function StreamPicture(props: {
  readonly stream: MediaStream;
  readonly label: string;
  readonly className: string;
}) {
  const { stream, label, className } = props;
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    video.srcObject = stream;
    return () => {
      video.srcObject = null;
    };
  }, [stream]);
  return (
    <video ref={videoRef} autoPlay muted playsInline aria-label={label} className={className} />
  );
}
