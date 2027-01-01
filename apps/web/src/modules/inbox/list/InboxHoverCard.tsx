import { HoverCard, HoverCardContent } from "@ui-sdk/react/hover-card";
import type { ReactNode } from "react";

import type { ShownCalendars } from "../../calendar/views/calendarColors.ts";
import { InboxHoverPeekContent } from "./InboxHoverPeekContent.tsx";
import type { useHoverPeek } from "./useHoverPeek.ts";

/** The one card that shows more of the row under the pointer, for every list inside it. */
export function InboxHoverCard(props: {
  readonly hoverPeek: ReturnType<typeof useHoverPeek>;
  readonly calendars: ShownCalendars;
  readonly isOff: boolean;
  readonly children: ReactNode;
}) {
  const { hoverPeek } = props;
  return (
    <HoverCard
      controller={hoverPeek.controller}
      disabled={props.isOff}
      delay={220}
      closeDelay={120}
      onOpenChange={hoverPeek.onOpenChange}
      onPayloadChange={hoverPeek.onPayloadChange}
    >
      {props.children}
      <HoverCardContent
        side="right"
        align="start"
        sideOffset={10}
        collisionPadding={12}
        className="airdust-popover-enter airdust-pop z-40 w-[340px] px-[18px] pt-4 pb-[17px] transition-[transform,opacity] duration-[260ms] ease-[cubic-bezier(.22,1,.36,1)] outline-none empty:invisible motion-reduce:transition-none"
      >
        {hoverPeek.item !== null && hoverPeek.peek !== undefined && (
          <div key={hoverPeek.item.id} className="airdust-backdrop-enter">
            <InboxHoverPeekContent
              item={hoverPeek.item}
              peek={hoverPeek.peek ?? undefined}
              calendars={props.calendars}
            />
          </div>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}
