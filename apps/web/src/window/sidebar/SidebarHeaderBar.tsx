import { Icon } from "../../ui/icons/icon.tsx";
import { IconTooltip } from "../../ui/popups/icon-tooltip.tsx";
import type { SourceProblem } from "../../workspace/workspaceProblem.ts";
import { isDesktopHost } from "../desktopHost.ts";
import { SidebarSettingsButton } from "./SidebarSettingsButton.tsx";

/** Top drag header bar for the expanded sidebar with Settings and Collapse controls. */
export function SidebarHeaderBar(props: {
  readonly problem: SourceProblem | null;
  readonly onOpenSettings: () => void;
  readonly onToggleCollapse: () => void;
}) {
  const nativeTrafficLights = isDesktopHost();
  return (
    <div className="airdust-drag-region airdust-open-width relative z-10 flex h-[54px] shrink-0 items-center justify-between px-1.5">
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
        <SidebarSettingsButton
          problem={props.problem}
          sizeClass="h-7 w-7"
          onOpenSettings={props.onOpenSettings}
        />
        <IconTooltip label="Collapse sidebar">
          <button
            type="button"
            data-fold="toggle"
            onClick={props.onToggleCollapse}
            aria-label="Collapse sidebar"
            className="airdust-press airdust-sidebar-item inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--sidebar-muted)] hover:text-[var(--sidebar-ink-active)]"
          >
            <Icon name="sidebar" />
          </button>
        </IconTooltip>
      </span>
    </div>
  );
}
