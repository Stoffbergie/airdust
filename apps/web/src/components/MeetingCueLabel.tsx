import { EVENT_BLOCK_TEXT } from "../lib/eventBlockText.ts";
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
      className={`pointer-events-none absolute inset-x-0 overflow-hidden text-ink ${
        EVENT_BLOCK_TEXT[props.compact ? "compact" : "regular"].cue
      }`}
    >
      <MeetingCueTime cue={props.cue} compact={props.compact} />
    </div>
  );
}
