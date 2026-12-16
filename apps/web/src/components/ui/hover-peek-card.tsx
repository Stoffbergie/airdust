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
        sideOffset={8}
        collisionPadding={12}
        className="airdust-popover-enter z-40 w-[296px] rounded-[12px] border border-hairline bg-[var(--sheet-canvas)] p-3.5 text-ink shadow-[var(--shadow-popover)] outline-none"
      >
        {content}
      </HoverCardContent>
    </HoverCard>
  );
}
