import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger } from "@ui-sdk/react/tooltip";
import type { ReactNode } from "react";

interface IconTooltipProps {
  readonly label: string;
  /** A second, quieter line. */
  readonly note?: string | undefined;
  readonly shortcut?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly side?: "bottom" | "right" | undefined;
  readonly children: ReactNode;
}

export function IconTooltip({
  label,
  note,
  shortcut,
  disabled = false,
  side = "bottom",
  children,
}: IconTooltipProps) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="airdust-no-drag inline-flex" />}>
        {children}
      </TooltipTrigger>
      {!disabled && (
        <TooltipContent
          side={side}
          sideOffset={6}
          className="airdust-popover-enter airdust-raised z-50 inline-flex max-w-[min(420px,90vw)] items-center gap-1.5 rounded-[7px] px-2 py-1 text-[11.5px] font-medium [overflow-wrap:anywhere]"
        >
          <span>
            {label}
            {note !== undefined && <span className="block text-ink-muted">{note}</span>}
          </span>
          {shortcut !== undefined && (
            <TooltipShortcut className="font-mono text-[10.5px] text-ink-muted">
              {shortcut}
            </TooltipShortcut>
          )}
        </TooltipContent>
      )}
    </Tooltip>
  );
}
