import { Hash } from "lucide-react";

import { type AvatarApp, AvatarMarks } from "./avatar-marks.tsx";

const BOX = {
  sm: { box: "h-6 w-6 rounded-[7px]", icon: 13 },
  md: { box: "h-7 w-7 rounded-[8px]", icon: 15 },
  tile: { box: "h-[46px] w-[46px] rounded-[13px]", icon: 21 },
};

interface ChannelEmblemProps {
  readonly app?: AvatarApp | undefined;
  readonly size?: keyof typeof BOX;
}

/** Stands where a person's avatar would, square so a channel is never taken for a person. */
export function ChannelEmblem({ app, size = "md" }: ChannelEmblemProps) {
  const { box, icon } = BOX[size];
  return (
    <AvatarMarks app={app} isLarge={size === "tile"}>
      <span
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center bg-avatar-blank text-ink-secondary ${box}`}
      >
        <Hash size={icon} strokeWidth={2.2} />
      </span>
    </AvatarMarks>
  );
}
