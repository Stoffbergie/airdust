import { HoverCard, HoverCardContent, HoverCardTrigger } from "@ui-sdk/react/hover-card";
import type { ReactNode } from "react";

interface HoverPeekCardProps {
  readonly trigger: ReactNode;
  readonly content: ReactNode;
  readonly side?: "top" | "right" | "bottom" | "left";
}

export function HoverPeekCard({ trigger, content, side = "right" }: HoverPeekCardProps) {
  return (
    <HoverCard delay={220} closeDelay={120}>
      <HoverCardTrigger render={<span className="inline-flex" />}>{trigger}</HoverCardTrigger>
      <HoverCardContent
        side={side}
        align="start"
        sideOffset={10}
        collisionPadding={12}
        className="airdust-popover-enter airdust-raised z-40 w-[380px] rounded-[13px] px-4 py-[15px] outline-none"
      >
        {content}
      </HoverCardContent>
    </HoverCard>
  );
}
