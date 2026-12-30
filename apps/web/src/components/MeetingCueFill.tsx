import type { CSSProperties } from "react";

import type { MeetingCue } from "../lib/meetingCues.ts";

/** The fill of a meeting that is counted to, as one shape with the part that reaches up from it. */
export function MeetingCueFill(props: {
  readonly cue: MeetingCue;
  readonly fill: CSSProperties;
  readonly color: string;
}) {
  const { reachPx, restFromPx } = props.cue;
  const fade = `linear-gradient(to bottom, transparent, #000 ${String(reachPx)}px)`;
  return (
    <div
      style={{
        ...props.fill,
        top: `${String(-reachPx)}px`,
        maskImage: reachPx > 0 ? fade : undefined,
      }}
      className="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden rounded-[7px] shadow-[0_0_0_1px_var(--sheet-canvas)] transition-[filter] duration-150 group-hover/meeting:brightness-[0.96]"
    >
      {restFromPx !== undefined && (
        <div
          data-meeting-rest
          style={{
            top: `${String(restFromPx)}px`,
            backgroundColor: `color-mix(in srgb, ${props.color} 18%, transparent)`,
          }}
          className="absolute inset-x-0 bottom-0"
        />
      )}
    </div>
  );
}
