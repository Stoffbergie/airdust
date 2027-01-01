import { type AvatarApp, AvatarMarks } from "./avatar-marks.tsx";
import { Icon } from "./icon.tsx";

const BOX = {
  sm: "h-6 w-6 rounded-[7px]",
  md: "h-7 w-7 rounded-[8px]",
  tile: "h-[46px] w-[46px] rounded-[13px]",
};

interface ChannelEmblemProps {
  readonly app?: AvatarApp | undefined;
  readonly size?: keyof typeof BOX;
}

/** Stands where a person's avatar would, square so a channel is never taken for a person. */
export function ChannelEmblem({ app, size = "md" }: ChannelEmblemProps) {
  return (
    <AvatarMarks app={app} isLarge={size === "tile"}>
      <span
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center bg-avatar-blank text-ink-secondary ${BOX[size]}`}
      >
        <Icon name="hash" size="fit" className="p-[23%]" />
      </span>
    </AvatarMarks>
  );
}
