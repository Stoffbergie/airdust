import { Hash } from "lucide-react";

import { type AvatarApp, AvatarMarks } from "./avatar-marks.tsx";

interface ChannelEmblemProps {
  readonly app?: AvatarApp | undefined;
  readonly size?: "sm" | "md";
}

/** Stands where a person's avatar would, square so a channel is never taken for a person. */
export function ChannelEmblem({ app, size = "md" }: ChannelEmblemProps) {
  const dimension = size === "sm" ? "h-6 w-6 rounded-[7px]" : "h-7 w-7 rounded-[8px]";
  return (
    <AvatarMarks app={app}>
      <span
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center bg-avatar-blank text-ink-secondary ${dimension}`}
      >
        <Hash size={size === "sm" ? 13 : 15} strokeWidth={2.2} />
      </span>
    </AvatarMarks>
  );
}
