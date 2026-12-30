import type { MeetingCue } from "../lib/meetingCues.ts";

/** The time until a meeting starts or ends. In a narrow column its last word is left out. */
export function MeetingCueTime({
  cue,
  isTight = false,
}: {
  readonly cue: MeetingCue;
  readonly isTight?: boolean;
}) {
  const hours = Math.floor(cue.minutes / 60);
  const minutes = cue.minutes % 60;
  const hasBoth = hours > 0 && minutes > 0;
  const showsUnit = (minutes > 0 || hours === 0) && !(hasBoth && isTight);
  return (
    <span className="whitespace-nowrap tabular-nums">
      {cue.kind === "next" && "in "}
      {hours > 0 && `${String(hours)} h`}
      {hasBoth && " "}
      {(minutes > 0 || hours === 0) && String(minutes)}
      {showsUnit && <span className={hasBoth ? "@max-[84px]:hidden" : ""}> min</span>}
      {cue.kind === "running" && <span className="@max-[68px]:hidden"> left</span>}
    </span>
  );
}
