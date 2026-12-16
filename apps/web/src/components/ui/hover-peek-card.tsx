import { HoverCard, HoverCardContent, HoverCardTrigger } from "@ui-sdk/react/hover-card";
import type { ReactNode } from "react";

interface HoverPeekCardProps {
  readonly trigger: ReactNode;
  readonly content: ReactNode;
  readonly side?: "top" | "right" | "bottom" | "left";
}

export function HoverPeekCard({ trigger, content, side = "right" }: HoverPeekCardProps) {
  return (
    <HoverCard>
      <HoverCardTrigger render={<div className="contents" />}>{trigger}</HoverCardTrigger>
      <HoverCardContent
        side={side}
        sideOffset={14}
        collisionPadding={12}
        className="airdust-popover-enter z-40 w-[380px] rounded-[13px] border border-hairline-strong bg-[var(--sheet-canvas)] px-4 py-[15px] text-ink shadow-[var(--shadow-popover)] outline-none"
      >
        {content}
      </HoverCardContent>
    </HoverCard>
  );
}
