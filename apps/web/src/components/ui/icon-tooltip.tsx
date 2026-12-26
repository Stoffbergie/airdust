import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger } from "@ui-sdk/react/tooltip";
import type { ReactNode } from "react";

interface IconTooltipProps {
  readonly label: string;
  readonly shortcut?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly side?: "bottom" | "right" | undefined;
  readonly children: ReactNode;
}

export function IconTooltip({
  label,
  shortcut,
  disabled = false,
  side = "bottom",
  children,
}: IconTooltipProps) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>{children}</TooltipTrigger>
      {!disabled && (
        <TooltipContent
          side={side}
          sideOffset={6}
          className="airdust-popover-enter z-50 inline-flex items-center gap-1.5 rounded-[7px] border border-hairline bg-[var(--sheet-canvas)] px-2 py-1 text-[11.5px] font-medium text-ink shadow-[var(--shadow-popover)]"
        >
          <span>{label}</span>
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
