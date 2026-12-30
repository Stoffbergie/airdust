import type { MeetingCue } from "../lib/meetingCues.ts";
import { MeetingCueTime } from "./MeetingCueTime.tsx";

/** Writes the time above or in the meeting, where it is clear of names and of the red line. */
export function MeetingCueLabel(props: { readonly cue: MeetingCue; readonly compact: boolean }) {
  const { place } = props.cue;
  if (place === undefined || place.at === "beside") return null;
  const style =
    place.at === "above"
      ? { bottom: `calc(100% + ${String(place.px)}px)` }
      : { top: `${String(place.px)}px` };
  return (
    <div
      data-meeting-cue
      style={style}
      className={`pointer-events-none absolute inset-x-0 overflow-hidden font-semibold text-ink ${
        props.compact
          ? "h-4 px-[7px] text-[11px] leading-4"
          : "h-[18px] px-[11px] text-[12.5px] leading-[18px]"
      }`}
    >
      <MeetingCueTime cue={props.cue} />
    </div>
  );
}
