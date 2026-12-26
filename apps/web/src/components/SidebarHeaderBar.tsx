import { PanelLeft, Settings } from "lucide-react";

import { isDesktopHost } from "../lib/desktopHost.ts";
import { IconTooltip } from "./ui/icon-tooltip.tsx";

/** Top drag header bar for the expanded sidebar with Settings and Collapse controls. */
export function SidebarHeaderBar(props: {
  readonly onOpenSettings: () => void;
  readonly onToggleCollapse: () => void;
}) {
  const nativeTrafficLights = isDesktopHost();
  return (
    <div className="airdust-drag-region flex h-[54px] shrink-0 items-center justify-between px-1.5">
      {nativeTrafficLights ? (
        <span className="inline-block w-[56px]" aria-hidden="true" />
      ) : (
        <span className="inline-flex items-center gap-2" aria-hidden="true">
          <span className="h-3 w-3 rounded-full bg-[var(--tl-red)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
          <span className="h-3 w-3 rounded-full bg-[var(--tl-yellow)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
          <span className="h-3 w-3 rounded-full bg-[var(--tl-green)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.14)]" />
        </span>
      )}
      <span className="airdust-no-drag inline-flex items-center gap-0.5">
        <IconTooltip label="Settings">
          <button
            type="button"
            onClick={props.onOpenSettings}
            aria-label="Settings"
            className="airdust-press airdust-sidebar-item inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)] hover:text-[var(--sidebar-ink-active)]"
          >
            <Settings size={15} strokeWidth={1.85} />
          </button>
        </IconTooltip>
        <IconTooltip label="Collapse sidebar">
          <button
            type="button"
            onClick={props.onToggleCollapse}
            aria-label="Collapse sidebar"
            className="airdust-press airdust-sidebar-item inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)] hover:text-[var(--sidebar-ink-active)]"
          >
            <PanelLeft size={15} strokeWidth={1.85} />
          </button>
        </IconTooltip>
      </span>
    </div>
  );
}
