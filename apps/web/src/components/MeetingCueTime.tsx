import type { MeetingCue } from "../lib/meetingCues.ts";

interface TimeWidths {
  readonly full: string;
  readonly medium: string;
  readonly tiny: string;
}

const OWN_LINE: Readonly<Record<"compact" | "regular", TimeWidths>> = {
  compact: {
    full: "hidden @min-[86px]:inline",
    medium: "hidden @min-[57px]:@max-[86px]:inline",
    tiny: "hidden @min-[34px]:@max-[57px]:inline",
  },
  regular: {
    full: "hidden @min-[100px]:inline",
    medium: "hidden @min-[68px]:@max-[100px]:inline",
    tiny: "hidden @min-[48px]:@max-[68px]:inline",
  },
};

const BESIDE_NAME: Readonly<Record<"compact" | "regular", TimeWidths>> = {
  compact: {
    full: "hidden @min-[130px]:inline",
    medium: "hidden @min-[98px]:@max-[130px]:inline",
    tiny: "hidden @min-[64px]:@max-[98px]:inline",
  },
  regular: {
    full: "hidden @min-[280px]:inline",
    medium: "hidden @min-[250px]:@max-[280px]:inline",
    tiny: "hidden @min-[190px]:@max-[250px]:inline",
  },
};

function writeCueTime({ kind, minutes }: MeetingCue) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const before = kind === "next" ? "in " : "";
  const after = kind === "running" ? " left" : "";
  if (hours === 0) {
    const time = `${String(rest)} min`;
    return { full: before + time + after, medium: before + time, tiny: `${String(rest)}m` };
  }
  if (rest === 0) {
    const time = `${String(hours)} h`;
    return { full: before + time + after, medium: before + time, tiny: `${String(hours)}h` };
  }
  const time = `${String(hours)} h ${String(rest)}`;
  return {
    full: `${before}${time} min${after}`,
    medium: before + time,
    tiny: hours < 10 ? `${String(hours)}h${String(rest).padStart(2, "0")}` : `${String(hours)}h`,
  };
}

/**
 * The time until a meeting starts or ends, as long as the meeting is wide enough for. It is left
 * out where even the shortest form would be cut off or would push out the name.
 */
export function MeetingCueTime(props: {
  readonly cue: MeetingCue;
  readonly compact: boolean;
  readonly isBesideName?: boolean;
}) {
  const time = writeCueTime(props.cue);
  const widths = (props.isBesideName === true ? BESIDE_NAME : OWN_LINE)[
    props.compact ? "compact" : "regular"
  ];
  const textClass = `shrink-0 whitespace-nowrap font-semibold tabular-nums ${
    props.isBesideName === true ? "text-[10.5px]" : ""
  }`;
  return (
    <>
      <span className={`${textClass} ${widths.full}`}>{time.full}</span>
      <span className={`${textClass} ${widths.medium}`}>{time.medium}</span>
      <span className={`${textClass} ${widths.tiny}`}>{time.tiny}</span>
    </>
  );
}
